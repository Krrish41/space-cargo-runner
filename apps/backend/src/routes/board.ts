import { Router } from 'express';
import { CONFIG_DEFAULTS, getGameConfig } from '../lib/config';
import { publicIdOf } from '../lib/players';
import { prisma } from '../lib/prisma';
import { seasonBoard } from '../lib/seasons';

/** Public, read-only data: config, leaderboard and the live feed. */
export const boardRouter = Router();

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

boardRouter.get('/config', async (_req, res) => {
  // The payout limits stay out of this answer, so nobody can aim just below them.
  const { instantPayoutPilot: _pilot, instantPayoutTotal: _total, ...config } = await getGameConfig().catch(() => CONFIG_DEFAULTS);
  res.json({ success: true, config });
});

boardRouter.get('/leaderboard', async (req, res) => {
  const { period: wanted } = req.query;
  const period = wanted === 'season' || wanted === 'weekly' ? wanted : 'allTime';
  const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit), 10) || 10));

  try {
    if (period === 'season') {
      res.json({ success: true, period, ...(await seasonBoard(limit)) });
      return;
    }
    if (period === 'weekly') {
      const best = await prisma.gameSession.groupBy({
        by: ['userId'],
        where: { createdAt: { gte: new Date(Date.now() - WEEK_MS) }, user: { banned: false } },
        _max: { score: true },
        orderBy: { _max: { score: 'desc' } },
        take: limit,
      });
      const users = await prisma.user.findMany({
        where: { id: { in: best.map((row) => row.userId) } },
        select: { id: true, username: true, xp: true, paint: true },
      });
      const byId = new Map(users.map((user) => [user.id, user]));
      const leaderboard = best.flatMap((row) => {
        const user = byId.get(row.userId);
        return user ? [{ id: publicIdOf(user.id), username: user.username, xp: user.xp, paint: user.paint, highScore: row._max.score ?? 0 }] : [];
      });
      res.json({ success: true, period, leaderboard });
      return;
    }

    const top = await prisma.user.findMany({
      where: { banned: false, highScore: { gt: 0 } },
      orderBy: { highScore: 'desc' },
      take: limit,
      select: { id: true, username: true, highScore: true, xp: true, paint: true },
    });
    res.json({ success: true, period, leaderboard: top.map((user) => ({ ...user, id: publicIdOf(user.id) })) });
  } catch (error) {
    console.error('Leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch leaderboard' });
  }
});

boardRouter.get('/feed', async (_req, res) => {
  try {
    const sessions = await prisma.gameSession.findMany({
      where: { user: { banned: false } },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { user: { select: { id: true, username: true } } },
    });
    const feed = sessions.map((run) => ({
      id: publicIdOf(run.user.id),
      username: run.user.username,
      xp: run.xpEarned,
      // Runs saved before the score column existed only have a distance.
      highScore: run.score || run.distance,
      at: run.createdAt.toISOString(),
    }));
    res.json({ success: true, feed });
  } catch (error) {
    console.error('Feed error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch feed' });
  }
});
