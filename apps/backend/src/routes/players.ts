import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { ethers } from 'ethers';
import { Router } from 'express';
import type { Server } from 'socket.io';
import { getGameConfig } from '../lib/config';
import { cleanUsername, isUuid, publicIdOf, toOwnProfile } from '../lib/players';
import { prisma } from '../lib/prisma';
import { exceedsPlaytime, MISSION_BONUSES, parseRun, PLAYTIME_WINDOW_MS, scoreOf, xpOf } from '../lib/runs';
import { provesWalletOwnership } from '../lib/walletLink';

const isPrismaError = (error: unknown, code: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

/** Pilot routes: sign in, link a wallet, save a run, rename. */
export function playersRouter(io: Server): Router {
  const router = Router();

  // Returns the pilot for a known id, or creates a new guest.
  router.post('/auth', async (req, res) => {
    const { userId } = req.body;
    try {
      const existing = isUuid(userId)
        ? await prisma.user.findUnique({ where: { id: userId }, include: { ship: true } })
        : null;
      if (existing?.ship) {
        res.json({ success: true, user: toOwnProfile(existing) });
        return;
      }
      if (existing) {
        const repaired = await prisma.user.update({
          where: { id: existing.id },
          data: { ship: { create: {} } },
          include: { ship: true },
        });
        res.json({ success: true, user: toOwnProfile(repaired) });
        return;
      }

      const username = `guest_${crypto.randomBytes(4).toString('hex')}`;
      const created = await prisma.user.create({
        data: { username, usernameLowercase: username, ship: { create: {} } },
        include: { ship: true },
      });
      res.json({ success: true, user: toOwnProfile(created) });
    } catch (error) {
      console.error('Auth error:', error);
      res.status(500).json({ success: false, message: 'Authentication failed' });
    }
  });

  // Links a wallet to a pilot, or signs in to the pilot that already owns it.
  // Both need a signature: a wallet address is public, so it proves nothing by itself.
  router.post('/wallet/bind', async (req, res) => {
    const { userId, walletAddress, signature, issuedAt } = req.body;
    if (!isUuid(userId) || typeof walletAddress !== 'string' || !ethers.isAddress(walletAddress)) {
      res.status(400).json({ success: false, message: 'Missing or invalid userId or walletAddress' });
      return;
    }
    if (!provesWalletOwnership(walletAddress, publicIdOf(userId), issuedAt, signature)) {
      res.status(401).json({ success: false, message: 'Sign the message in your wallet to link it' });
      return;
    }

    const address = ethers.getAddress(walletAddress);
    try {
      const owner = await prisma.user.findFirst({
        where: { walletAddress: { in: [address, address.toLowerCase()] } },
        include: { ship: true },
      });
      if (owner) {
        res.json({ success: true, user: toOwnProfile(owner) });
        return;
      }
      const user = await prisma.user.update({
        where: { id: userId },
        data: { walletAddress: address },
        include: { ship: true },
      });
      res.json({ success: true, user: toOwnProfile(user) });
    } catch (error) {
      if (isPrismaError(error, 'P2025')) {
        res.status(404).json({ success: false, message: 'Pilot not found' });
        return;
      }
      console.error('Wallet bind error:', error);
      res.status(500).json({ success: false, message: 'Failed to bind wallet' });
    }
  });

  // Saves one finished run. `runId` makes it safe to send the same run twice.
  router.post('/user/sync', async (req, res) => {
    const { userId, runId } = req.body;
    if (!isUuid(userId) || (runId !== undefined && !isUuid(runId))) {
      res.status(400).json({ success: false, message: 'Missing or invalid userId or runId' });
      return;
    }

    try {
      const config = await getGameConfig();
      if (config.maintenanceMode) {
        res.status(503).json({ success: false, message: 'Scores are paused for maintenance. Try again later.' });
        return;
      }

      const run = parseRun(req.body, config.difficultySpawnScale);
      if (typeof run === 'string') {
        res.status(400).json({ success: false, message: run });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: userId }, include: { ship: true } });
      if (!user) {
        res.status(404).json({ success: false, message: 'Pilot not found' });
        return;
      }
      if (user.banned) {
        res.status(403).json({ success: false, message: 'This pilot is banned' });
        return;
      }

      if (runId) {
        const saved = await prisma.gameSession.findUnique({ where: { id: runId }, select: { userId: true } });
        if (saved) {
          if (saved.userId === userId) res.json({ success: true, duplicate: true, user: toOwnProfile(user) });
          else res.status(400).json({ success: false, message: 'Invalid runId' });
          return;
        }
      }

      const recent = await prisma.gameSession.aggregate({
        where: { userId, createdAt: { gte: new Date(Date.now() - PLAYTIME_WINDOW_MS) } },
        _sum: { distance: true },
      });
      if (exceedsPlaytime((recent._sum.distance ?? 0) + run.distance, user.createdAt)) {
        res.status(400).json({ success: false, message: 'More flight time than this account can have played' });
        return;
      }

      const score = scoreOf(run);
      let coins = run.coins;
      let xp = xpOf(score);
      const missions: string[] = [];
      for (const mission of MISSION_BONUSES) {
        if (run[mission.field] < mission.target) continue;
        const earlier = await prisma.gameSession.findFirst({
          where: { userId, [mission.field]: { gte: mission.target } },
          select: { id: true },
        });
        if (earlier) continue;
        coins += mission.coins;
        xp += mission.xp;
        missions.push(mission.id);
      }

      const [, , updated] = await prisma.$transaction([
        prisma.gameSession.create({
          data: {
            ...(runId ? { id: runId } : {}),
            userId,
            distance: run.distance,
            score,
            cargoCollected: run.cargoCollected,
            coinsEarned: coins,
            xpEarned: xp,
          },
        }),
        prisma.user.updateMany({ where: { id: userId, highScore: { lt: score } }, data: { highScore: score } }),
        prisma.user.update({
          where: { id: userId },
          data: { coins: { increment: coins }, xp: { increment: xp } },
          include: { ship: true },
        }),
      ]);

      io.emit('runFinished', {
        id: publicIdOf(userId),
        username: updated.username,
        xp,
        highScore: score,
        at: new Date().toISOString(),
      });
      res.json({ success: true, score, missions, user: toOwnProfile(updated) });
    } catch (error) {
      // Two copies of the same run arrived together and the other one won.
      if (isPrismaError(error, 'P2002')) {
        const user = await prisma.user.findUnique({ where: { id: userId }, include: { ship: true } });
        res.json({ success: true, duplicate: true, user: user && toOwnProfile(user) });
        return;
      }
      console.error('Sync error:', error);
      res.status(500).json({ success: false, message: 'Sync failed' });
    }
  });

  router.post('/user/rename', async (req, res) => {
    const { userId, newName } = req.body;
    const username = cleanUsername(newName);
    if (!isUuid(userId)) {
      res.status(400).json({ success: false, message: 'Missing or invalid userId' });
      return;
    }
    if (!username) {
      res.status(400).json({ success: false, message: 'Use 3 to 20 letters, numbers, spaces, dots, dashes or underscores.' });
      return;
    }
    try {
      const user = await prisma.user.update({
        where: { id: userId },
        data: { username, usernameLowercase: username.toLowerCase() },
        include: { ship: true },
      });
      res.json({ success: true, user: toOwnProfile(user) });
    } catch (error) {
      if (isPrismaError(error, 'P2002')) {
        res.status(400).json({ success: false, message: 'Name already taken' });
        return;
      }
      if (isPrismaError(error, 'P2025')) {
        res.status(404).json({ success: false, message: 'Pilot not found' });
        return;
      }
      console.error('Rename error:', error);
      res.status(500).json({ success: false, message: 'Failed to rename' });
    }
  });

  return router;
}
