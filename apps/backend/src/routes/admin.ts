import { Prisma } from '@prisma/client';
import { Request, Response, Router } from 'express';
import { isAdminConfigured, issueToken, requireAdmin, verifyAdminPassword } from '../lib/adminAuth';
import { readClaimNonce } from '../lib/chain';
import { getGameConfig, updateGameConfig } from '../lib/config';
import { cleanUsername } from '../lib/players';
import { prisma } from '../lib/prisma';

const router = Router();

const DAY_MS = 1000 * 60 * 60 * 24;

const pageOf = (req: Request, max: number) => ({
  take: Math.min(max, Math.max(1, parseInt(String(req.query.take), 10) || 50)),
  skip: Math.max(0, parseInt(String(req.query.skip), 10) || 0),
});

// ---- Anti-cheat heuristic ------------------------------------------------
// Flags runs whose numbers the game cannot produce. New runs are also checked on
// the way in (lib/runs.ts); this mainly catches rows saved before that existed.
function inspectSession(s: { distance: number; coinsEarned: number; cargoCollected: number }): {
  suspicious: boolean;
  reason?: string;
} {
  if (s.distance > 200000) return { suspicious: true, reason: 'Distance exceeds plausible maximum' };
  // 20 credits per cargo is the most a pickup gives, plus the one-time mission bonus.
  if (s.coinsEarned > s.cargoCollected * 20 + 120) {
    return { suspicious: true, reason: 'More coins than the cargo collected can give' };
  }
  return { suspicious: false };
}

// =========================================================================
// Auth
// =========================================================================

/** POST /api/admin/login  { password } -> { token } */
router.post('/login', (req: Request, res: Response): void => {
  if (!isAdminConfigured()) {
    res.status(503).json({ error: 'Admin panel is not configured. Set ADMIN_TOKEN_SECRET and ADMIN_PASSWORD.' });
    return;
  }
  const { password } = req.body || {};
  if (!verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }
  res.json({ success: true, token: issueToken() });
});

/** GET /api/admin/session -> validate current token */
router.get('/session', requireAdmin, (_req: Request, res: Response): void => {
  res.json({ success: true });
});

// Everything below requires a valid admin token.
router.use(requireAdmin);

// =========================================================================
// Analytics / overview
// =========================================================================

router.get('/analytics', async (_req: Request, res: Response): Promise<void> => {
  try {
    const now = Date.now();
    const since1d = new Date(now - DAY_MS);
    const since7d = new Date(now - 7 * DAY_MS);

    const [
      totalUsers,
      totalSessions,
      runsToday,
      activeToday,
      active7d,
      coinAgg,
      earnedAgg,
      claimAgg,
      pendingClaims,
      topUser,
      recentSignups,
      recentSessions,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.gameSession.count(),
      prisma.gameSession.count({ where: { createdAt: { gte: since1d } } }),
      prisma.gameSession.groupBy({ by: ['userId'], where: { createdAt: { gte: since1d } } }),
      prisma.gameSession.groupBy({ by: ['userId'], where: { createdAt: { gte: since7d } } }),
      prisma.user.aggregate({ _sum: { coins: true } }),
      prisma.gameSession.aggregate({ _sum: { coinsEarned: true } }),
      prisma.rewardClaim.aggregate({ _sum: { amount: true }, where: { status: { not: 'rejected' } } }),
      prisma.rewardClaim.count({ where: { status: 'pending' } }),
      prisma.user.findFirst({ orderBy: { highScore: 'desc' }, select: { highScore: true } }),
      prisma.user.findMany({ where: { createdAt: { gte: since7d } }, select: { createdAt: true } }),
      prisma.gameSession.findMany({ where: { createdAt: { gte: since7d } }, select: { createdAt: true } }),
    ]);

    const byDay = (rows: { createdAt: Date }[]) => {
      const days = new Map<string, number>();
      for (let i = 6; i >= 0; i--) days.set(new Date(now - i * DAY_MS).toISOString().slice(0, 10), 0);
      for (const row of rows) {
        const day = row.createdAt.toISOString().slice(0, 10);
        const count = days.get(day);
        if (count !== undefined) days.set(day, count + 1);
      }
      return Array.from(days, ([date, count]) => ({ date, count }));
    };

    res.json({
      totalUsers,
      totalSessions,
      activeUsersToday: activeToday.length,
      activeUsers7d: active7d.length,
      runsToday,
      coinsInCirculation: coinAgg._sum.coins || 0,
      coinsEarnedAllTime: earnedAgg._sum.coinsEarned || 0,
      tokensClaimedAllTime: claimAgg._sum.amount || 0,
      pendingClaims,
      topScore: topUser?.highScore || 0,
      signupsByDay: byDay(recentSignups),
      runsByDay: byDay(recentSessions),
    });
  } catch (error) {
    console.error('Admin analytics error:', error);
    res.status(500).json({ error: 'Failed to load analytics' });
  }
});

// =========================================================================
// Users
// =========================================================================

router.get('/users', async (req: Request, res: Response): Promise<void> => {
  try {
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const where: Prisma.UserWhereInput = q
      ? {
          OR: [
            { usernameLowercase: { contains: q } },
            { walletAddress: { contains: q, mode: 'insensitive' } },
            { id: { contains: q } },
          ],
        }
      : {};

    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageOf(req, 100),
        select: {
          id: true, username: true, walletAddress: true, coins: true,
          xp: true, highScore: true, role: true, banned: true, createdAt: true,
          _count: { select: { sessions: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);

    res.json({ total, users: rows.map(({ _count, ...user }) => ({ ...user, sessionCount: _count.sessions })) });
  } catch (error) {
    console.error('Admin users error:', error);
    res.status(500).json({ error: 'Failed to load users' });
  }
});

/** PATCH /api/admin/users/:id  { coins?, xp?, highScore?, role?, banned?, username? } */
router.patch('/users/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { coins, xp, highScore, role, banned, username } = req.body || {};
    const data: Prisma.UserUpdateInput = {};
    if (coins !== undefined && Number.isFinite(Number(coins))) data.coins = Math.max(0, Math.floor(Number(coins)));
    if (xp !== undefined && Number.isFinite(Number(xp))) data.xp = Math.max(0, Math.floor(Number(xp)));
    if (highScore !== undefined && Number.isFinite(Number(highScore))) data.highScore = Math.max(0, Math.floor(Number(highScore)));
    if (role === 'player' || role === 'admin') data.role = role;
    if (typeof banned === 'boolean') data.banned = banned;
    if (username !== undefined) {
      const name = cleanUsername(username);
      if (!name) {
        res.status(400).json({ error: 'Use 3 to 20 letters, numbers, spaces, dots, dashes or underscores.' });
        return;
      }
      data.username = name;
      data.usernameLowercase = name.toLowerCase();
    }

    const user = await prisma.user.update({ where: { id: String(req.params.id) }, data, include: { ship: true } });
    res.json({ success: true, user });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      res.status(400).json({ error: 'Username already taken' });
      return;
    }
    console.error('Admin user update error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

/** POST /api/admin/users/:id/ban { banned } */
router.post('/users/:id/ban', async (req: Request, res: Response): Promise<void> => {
  try {
    const banned = req.body?.banned !== false;
    const user = await prisma.user.update({ where: { id: String(req.params.id) }, data: { banned } });
    res.json({ success: true, banned: user.banned });
  } catch (error) {
    console.error('Admin ban error:', error);
    res.status(500).json({ error: 'Failed to update ban state' });
  }
});

/** DELETE /api/admin/users/:id — removes user and dependent rows. */
router.delete('/users/:id', async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  try {
    await prisma.$transaction([
      prisma.gameSession.deleteMany({ where: { userId: id } }),
      prisma.rewardClaim.deleteMany({ where: { userId: id } }),
      prisma.ship.deleteMany({ where: { userId: id } }),
      prisma.user.delete({ where: { id } }),
    ]);
    res.json({ success: true });
  } catch (error) {
    console.error('Admin delete error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// =========================================================================
// Sessions + anti-cheat
// =========================================================================

router.get('/sessions', async (req: Request, res: Response): Promise<void> => {
  try {
    const { take, skip } = pageOf(req, 200);
    const suspiciousOnly = req.query.suspicious === 'true';

    const rows = await prisma.gameSession.findMany({
      orderBy: { createdAt: 'desc' },
      take: suspiciousOnly ? 500 : take,
      skip: suspiciousOnly ? 0 : skip,
      include: { user: { select: { username: true } } },
    });

    let mapped = rows.map((s) => {
      const verdict = inspectSession(s);
      return {
        id: s.id, userId: s.userId, username: s.user.username,
        distance: s.distance, score: s.score, cargoCollected: s.cargoCollected,
        coinsEarned: s.coinsEarned, xpEarned: s.xpEarned,
        createdAt: s.createdAt, suspicious: verdict.suspicious, suspicionReason: verdict.reason,
      };
    });
    if (suspiciousOnly) mapped = mapped.filter((s) => s.suspicious).slice(0, take);

    res.json({ sessions: mapped });
  } catch (error) {
    console.error('Admin sessions error:', error);
    res.status(500).json({ error: 'Failed to load sessions' });
  }
});

router.delete('/sessions/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.gameSession.delete({ where: { id: String(req.params.id) } });
    res.json({ success: true });
  } catch (error) {
    console.error('Admin session delete error:', error);
    res.status(500).json({ error: 'Failed to delete session' });
  }
});

// =========================================================================
// Reward-claim moderation
// =========================================================================

router.get('/claims', async (req: Request, res: Response): Promise<void> => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const rows = await prisma.rewardClaim.findMany({
      where: status === 'all' ? {} : { status },
      orderBy: { createdAt: 'desc' },
      ...pageOf(req, 200),
      include: { user: { select: { username: true } } },
    });

    res.json({
      claims: rows.map((c) => ({
        id: c.id, userId: c.userId, username: c.user.username,
        walletAddress: c.walletAddress, amount: c.amount, nonce: c.nonce,
        status: c.status, claimed: c.claimed, createdAt: c.createdAt,
      })),
    });
  } catch (error) {
    console.error('Admin claims error:', error);
    res.status(500).json({ error: 'Failed to load claims' });
  }
});

/** POST /api/admin/claims/:id/moderate { status: 'approved' | 'rejected' } */
router.post('/claims/:id/moderate', async (req: Request, res: Response): Promise<void> => {
  try {
    const status = req.body?.status;
    if (status !== 'approved' && status !== 'rejected') {
      res.status(400).json({ error: 'status must be approved or rejected' });
      return;
    }

    const claim = await prisma.rewardClaim.findUnique({ where: { id: String(req.params.id) } });
    if (!claim) {
      res.status(404).json({ error: 'Claim not found' });
      return;
    }
    if (claim.status === status) {
      res.json({ success: true, status });
      return;
    }
    if (claim.status === 'rejected') {
      // Its credits went back to the pilot, who can simply withdraw again.
      res.status(409).json({ error: 'This claim was already refunded, so it cannot be approved again.' });
      return;
    }
    if (status === 'approved') {
      await prisma.rewardClaim.update({ where: { id: claim.id }, data: { status } });
      res.json({ success: true, status });
      return;
    }

    // Rejecting refunds the credits. The contract is the only one that knows
    // whether the tokens were already minted, so ask it first.
    let used = claim.claimed;
    if (!used) {
      try {
        used = (await readClaimNonce(claim.walletAddress)) > claim.nonce;
      } catch (error) {
        console.error('Claim nonce lookup failed:', error);
        res.status(502).json({ error: 'Could not check the claim on-chain, so nothing was changed. Try again.' });
        return;
      }
    }
    if (used) {
      await prisma.rewardClaim.update({ where: { id: claim.id }, data: { claimed: true } });
      res.status(409).json({ error: 'These tokens were already claimed on-chain, so the credits cannot be refunded.' });
      return;
    }

    await prisma.$transaction(async (tx) => {
      const changed = await tx.rewardClaim.updateMany({
        where: { id: claim.id, status: { not: 'rejected' } },
        data: { status },
      });
      if (changed.count === 1) {
        await tx.user.update({ where: { id: claim.userId }, data: { coins: { increment: claim.amount } } });
      }
    });
    res.json({ success: true, status });
  } catch (error) {
    console.error('Admin claim moderate error:', error);
    res.status(500).json({ error: 'Failed to moderate claim' });
  }
});

// =========================================================================
// Game config
// =========================================================================

router.get('/config', async (_req: Request, res: Response): Promise<void> => {
  res.json({ config: await getGameConfig() });
});

router.put('/config', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, config: await updateGameConfig(req.body || {}) });
  } catch (error) {
    console.error('Admin config update error:', error);
    res.status(500).json({ error: 'Failed to update config' });
  }
});

export default router;
