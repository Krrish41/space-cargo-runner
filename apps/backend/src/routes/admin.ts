import { Prisma } from '@prisma/client';
import { Request, Response, Router } from 'express';
import { isAdminConfigured, issueToken, requireAdmin, verifyAdminPassword } from '../lib/adminAuth';
import { describeWithdrawals } from '../lib/chain';
import { getGameConfig, updateGameConfig } from '../lib/config';
import { MOST_MISSION_COINS } from '../lib/missions';
import { cleanUsername, isUuid, lockPilot, MAX_INT } from '../lib/players';
import { prisma } from '../lib/prisma';
import { recountSeason } from '../lib/seasons';

const router = Router();

const DAY_MS = 1000 * 60 * 60 * 24;

const pageOf = (req: Request, max: number) => ({
  take: Math.min(max, Math.max(1, parseInt(String(req.query.take), 10) || 50)),
  skip: Math.min(MAX_INT, Math.max(0, parseInt(String(req.query.skip), 10) || 0)),
});

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** Fits it into a whole-number column of the database. */
const whole = (value: number) => Math.min(MAX_INT, Math.max(0, Math.floor(value)));

const isMissing = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';

// ---- Anti-cheat heuristic ------------------------------------------------
// Flags runs whose numbers the game cannot produce. Every new run is played again by
// the server (lib/runs.ts), so this only finds rows saved before that existed.
function inspectSession(s: { distance: number; coinsEarned: number; cargoCollected: number }): {
  suspicious: boolean;
  reason?: string;
} {
  if (s.distance > 200000) return { suspicious: true, reason: 'Distance exceeds plausible maximum' };
  // 20 credits per cargo is the most a pickup gives, plus the bonuses of missions.
  if (s.coinsEarned > s.cargoCollected * 20 + MOST_MISSION_COINS) {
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

router.param('id', (_req, res, next, id) => {
  if (isUuid(id)) next();
  else res.status(404).json({ error: 'Not found' });
});

// =========================================================================
// Analytics / overview
// =========================================================================

interface DayCount {
  date: string;
  count: number;
}

router.get('/analytics', async (_req: Request, res: Response): Promise<void> => {
  try {
    const now = Date.now();
    const since1d = new Date(now - DAY_MS);
    const since7d = new Date(now - 7 * DAY_MS);

    const [
      totalUsers,
      totalSessions,
      runsToday,
      [active],
      coinAgg,
      earnedAgg,
      claimAgg,
      pendingClaims,
      topUser,
      signups,
      runs,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.gameSession.count(),
      prisma.gameSession.count({ where: { createdAt: { gte: since1d } } }),
      prisma.$queryRaw<{ today: number; week: number }[]>`
        SELECT count(DISTINCT "userId") FILTER (WHERE "createdAt" >= ${since1d})::int AS "today", count(DISTINCT "userId")::int AS "week"
        FROM "GameSession" WHERE "createdAt" >= ${since7d}`,
      prisma.user.aggregate({ _sum: { coins: true } }),
      prisma.gameSession.aggregate({ _sum: { coinsEarned: true } }),
      prisma.rewardClaim.aggregate({ _sum: { amount: true }, where: { status: { not: 'rejected' } } }),
      prisma.rewardClaim.count({ where: { status: 'pending' } }),
      prisma.user.findFirst({ orderBy: { highScore: 'desc' }, select: { highScore: true } }),
      prisma.$queryRaw<DayCount[]>`SELECT to_char("createdAt", 'YYYY-MM-DD') AS "date", count(*)::int AS "count" FROM "User" WHERE "createdAt" >= ${since7d} GROUP BY 1`,
      prisma.$queryRaw<DayCount[]>`SELECT to_char("createdAt", 'YYYY-MM-DD') AS "date", count(*)::int AS "count" FROM "GameSession" WHERE "createdAt" >= ${since7d} GROUP BY 1`,
    ]);

    /** The last seven days, also those on which nothing happened. */
    const byDay = (rows: DayCount[]): DayCount[] => Array.from({ length: 7 }, (_, i) => {
      const date = new Date(now - (6 - i) * DAY_MS).toISOString().slice(0, 10);
      return { date, count: rows.find((row) => row.date === date)?.count ?? 0 };
    });

    res.json({
      totalUsers,
      totalSessions,
      activeUsersToday: active.today,
      activeUsers7d: active.week,
      runsToday,
      coinsInCirculation: coinAgg._sum.coins || 0,
      coinsEarnedAllTime: earnedAgg._sum.coinsEarned || 0,
      tokensClaimedAllTime: claimAgg._sum.amount || 0,
      pendingClaims,
      topScore: topUser?.highScore || 0,
      signupsByDay: byDay(signups),
      runsByDay: byDay(runs),
    });
  } catch (error) {
    console.error('Admin analytics error:', error);
    res.status(500).json({ error: 'Failed to load analytics' });
  }
});

/** GET /api/admin/withdrawals -> { ok, message }. Not a part of the analytics, because the blockchain can take seconds to answer. */
router.get('/withdrawals', async (_req: Request, res: Response): Promise<void> => {
  res.json(await describeWithdrawals());
});

// =========================================================================
// Users
// =========================================================================

router.get('/users', async (req: Request, res: Response): Promise<void> => {
  try {
    const q = String(req.query.q ?? '').replaceAll('\0', '').trim().toLowerCase();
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
          xp: true, highScore: true, role: true, banned: true, reviewClaims: true, createdAt: true,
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

/**
 * PATCH /api/admin/users/:id  { coins?, coinsBefore?, xp?, highScore?, role?, banned?, reviewClaims?, username? }
 *
 * With `coinsBefore` the credits change only if they still have that value. The pilot may
 * have withdrawn or earned some since the admin opened the page.
 */
router.patch('/users/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { coins, coinsBefore, xp, highScore, role, banned, reviewClaims, username } = req.body || {};
    const data: Prisma.UserUpdateManyMutationInput = {};
    if (isNumber(coins)) data.coins = whole(coins);
    if (isNumber(xp)) data.xp = whole(xp);
    if (isNumber(highScore)) data.highScore = whole(highScore);
    if (role === 'player' || role === 'admin') data.role = role;
    if (typeof banned === 'boolean') data.banned = banned;
    if (typeof reviewClaims === 'boolean') data.reviewClaims = reviewClaims;
    if (username !== undefined) {
      const name = cleanUsername(username);
      if (!name) {
        res.status(400).json({ error: 'Use 3 to 20 letters, numbers, spaces, dots, dashes or underscores.' });
        return;
      }
      data.username = name;
      data.usernameLowercase = name.toLowerCase();
    }

    const id = String(req.params.id);
    const expected = data.coins !== undefined && isNumber(coinsBefore) ? { coins: whole(coinsBefore) } : {};
    const nothingToSave = Object.keys(data).length === 0;
    const { count } = nothingToSave ? { count: 1 } : await prisma.user.updateMany({ where: { id, ...expected }, data });
    const user = await prisma.user.findUnique({ where: { id }, include: { ship: true } });
    if (!user) {
      res.status(404).json({ error: 'Pilot not found' });
      return;
    }
    if (count === 0) {
      res.status(409).json({ error: `The credits have changed to ${user.coins} in the meantime. Nothing was saved. Close this and try again.` });
      return;
    }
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
    if (isMissing(error)) {
      res.status(404).json({ error: 'Pilot not found' });
      return;
    }
    console.error('Admin ban error:', error);
    res.status(500).json({ error: 'Failed to update ban state' });
  }
});

/** DELETE /api/admin/users/:id — removes user and dependent rows. */
router.delete('/users/:id', async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  try {
    // Their claims count for the daily limit, and unused signatures stay valid whatever is deleted here.
    if (await prisma.rewardClaim.count({ where: { userId: id, signature: { not: '' } } })) {
      res.status(409).json({ error: 'This pilot has signed withdrawals, which must stay on record. Ban the pilot instead.' });
      return;
    }
    await prisma.$transaction([
      prisma.gameSession.deleteMany({ where: { userId: id } }),
      prisma.rewardClaim.deleteMany({ where: { userId: id } }),
      prisma.ship.deleteMany({ where: { userId: id } }),
      prisma.user.delete({ where: { id } }),
    ]);
    res.json({ success: true });
  } catch (error) {
    if (isMissing(error)) {
      res.status(404).json({ error: 'Pilot not found' });
      return;
    }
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
    const id = String(req.params.id);
    const run = await prisma.gameSession.findUnique({ where: { id }, select: { userId: true, createdAt: true } });
    if (!run) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await lockPilot(tx, run.userId);
      await tx.gameSession.deleteMany({ where: { id } });
      await recountSeason(tx, run.userId, run.createdAt);
    });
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
    const status = ['pending', 'approved', 'rejected'].find((known) => known === req.query.status);
    const rows = await prisma.rewardClaim.findMany({
      where: { status },
      orderBy: { createdAt: 'desc' },
      ...pageOf(req, 200),
      include: { user: { select: { username: true } } },
    });

    res.json({
      claims: rows.map((c) => ({
        id: c.id, userId: c.userId, username: c.user.username,
        walletAddress: c.walletAddress, amount: c.amount, nonce: c.nonce,
        status: c.status, claimed: c.claimed, signed: c.signature !== '', note: c.note, createdAt: c.createdAt,
      })),
    });
  } catch (error) {
    console.error('Admin claims error:', error);
    res.status(500).json({ error: 'Failed to load claims' });
  }
});

/**
 * POST /api/admin/claims/:id/moderate { status: 'approved' | 'rejected' }
 *
 * Approving lets the pilot fetch the signature. Rejecting gives the credits back, and is
 * possible only before that: once signed, the contract accepts the claim at any time.
 */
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

    // Each update carries its condition, so a signature handed out in the same moment wins.
    const changed = await prisma.$transaction(async (tx) => {
      if (status === 'approved') {
        const { count } = await tx.rewardClaim.updateMany({ where: { id: claim.id, status: 'pending' }, data: { status } });
        return count === 1;
      }
      const { count } = await tx.rewardClaim.updateMany({
        where: { id: claim.id, status: { not: 'rejected' }, signature: '' },
        data: { status },
      });
      if (count === 1) await tx.user.update({ where: { id: claim.userId }, data: { coins: { increment: claim.amount } } });
      return count === 1;
    });
    if (!changed) {
      res.status(409).json({
        error: status === 'approved'
          ? 'This claim was already refunded, so it cannot be approved again.'
          : 'This claim is already signed. The pilot can use it at any time, so the credits cannot be given back.',
      });
      return;
    }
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
  try {
    res.json({ config: await getGameConfig() });
  } catch {
    res.status(500).json({ error: 'Failed to load the settings' });
  }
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
