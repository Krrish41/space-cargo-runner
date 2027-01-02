import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { ethers } from 'ethers';
import { Router } from 'express';
import type { Server } from 'socket.io';
import { asPilot, findPilotByKey, keyHashOf } from '../lib/auth';
import { finishFirst, openForOtherWallet } from '../lib/claims';
import { getGameConfig } from '../lib/config';
import { afterRun, completed, dayOf } from '../lib/missions';
import type { Progress } from '../lib/missions';
import { cleanUsername, isUuid, lockPilot, publicIdOf, toOwnProfile } from '../lib/players';
import type { UserWithShip } from '../lib/players';
import { prisma } from '../lib/prisma';
import { addressOf, countInDatabase } from '../lib/rateLimit';
import { honoursOf, progressOf } from '../lib/progress';
import { airtimeLeft, flyAgain, readRun, scoreOf, xpOf } from '../lib/runs';
import { enterRuns, seasonOf } from '../lib/seasons';
import { RULES_VERSION } from '../lib/sim';
import { provesWalletOwnership } from '../lib/walletLink';

const HOUR_MS = 60 * 60 * 1000;
const NEW_PILOTS_PER_HOUR = 60;
const REPLAYS_PER_MINUTE = 30;
const MAX_NEW_TICKETS = 10;
// More than the 50 runs a browser keeps for a server that cannot be reached.
const MAX_OPEN_TICKETS = 60;

const isPrismaError = (error: unknown, code: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

// Neon sleeps too, and its first answer can take a few seconds.
const PATIENT = { maxWait: 10_000, timeout: 15_000 };

/** The pilot, what they have done so far, and the time here, because the missions of a day begin at midnight in UTC. */
const withProgress = (pilot: UserWithShip, progress: Progress) => ({ user: toOwnProfile(pilot), progress, now: Date.now() });

/** Makes a new guest who is signed in with this key. */
async function createGuest(hash: string): Promise<UserWithShip> {
  const username = `guest_${crypto.randomBytes(4).toString('hex')}`;
  try {
    return await prisma.user.create({
      data: { username, usernameLowercase: username, hadKey: true, ship: { create: {} }, keys: { create: { hash } } },
      include: { ship: true },
    });
  } catch (error) {
    // The same browser asked twice at once and the other request won.
    const pilot = isPrismaError(error, 'P2002') ? await findPilotByKey(hash) : null;
    if (!pilot) throw error;
    return pilot;
  }
}

/**
 * Pilots from before keys existed were recognised by their id alone, and those ids
 * used to be public. Such an id works one last time here, to register the browser's
 * key. Returns 'wallet' if the pilot has a wallet, because then only a signature
 * from that wallet is proof enough.
 */
async function takeOverOldPilot(userId: string, hash: string): Promise<UserWithShip | 'wallet' | null> {
  return prisma.$transaction(async (tx) => {
    await lockPilot(tx, userId);
    const pilot = await tx.user.findUnique({ where: { id: userId }, include: { ship: true, _count: { select: { keys: true } } } });
    if (!pilot || pilot.hadKey || pilot._count.keys > 0) return null;
    if (pilot.walletAddress) return 'wallet';
    return tx.user.update({
      where: { id: userId },
      data: { reviewClaims: true, hadKey: true, keys: { create: { hash } }, ...(pilot.ship ? {} : { ship: { create: {} } }) },
      include: { ship: true },
    });
  }, PATIENT);
}

/** Tickets for the next runs. The browser keeps a few, so a sleeping server does not stop anyone. */
async function issueTickets(userId: string, wanted: unknown) {
  const count = Math.min(MAX_NEW_TICKETS, Math.max(0, Math.floor(Number(wanted)) || 0));
  if (count === 0) return {};
  const { difficultySpeedScale: speedScale, difficultySpawnScale: spawnScale } = await getGameConfig();
  const tickets = Array.from({ length: count }, () => ({
    id: crypto.randomUUID(), userId, seed: crypto.randomInt(-(2 ** 31), 2 ** 31), speedScale, spawnScale,
  }));
  await prisma.runTicket.createMany({ data: tickets });
  const surplus = await prisma.runTicket.findMany({
    where: { userId }, orderBy: { createdAt: 'desc' }, skip: MAX_OPEN_TICKETS, select: { id: true },
  });
  if (surplus.length > 0) await prisma.runTicket.deleteMany({ where: { id: { in: surplus.map((ticket) => ticket.id) } } });
  return { rules: RULES_VERSION, tickets: tickets.map(({ userId: _userId, ...ticket }) => ticket) };
}

/** Pilot routes: sign in, link a wallet, get tickets, save a run, rename. */
export function playersRouter(io: Server): Router {
  const router = Router();
  const countNewPilots = countInDatabase('new-pilot', HOUR_MS);
  const countReplays = countInDatabase('replay', 60_000);

  // Returns the pilot of this browser's key, or creates a new guest for it.
  router.post('/auth', async (req, res) => {
    const hash = keyHashOf(req);
    if (!hash) {
      res.status(426).json({ success: false, message: 'There is a new version of the game. Reload the page.' });
      return;
    }
    const welcome = async (pilot: UserWithShip, more = {}) => {
      const [progress, tickets] = await Promise.all([progressOf(prisma, pilot.id, new Date()), issueTickets(pilot.id, req.body.tickets)]);
      res.json({ success: true, ...withProgress(pilot, progress), ...more, ...tickets });
    };
    try {
      const known = await findPilotByKey(hash);
      if (known) {
        await welcome(known);
        return;
      }
      const old = isUuid(req.body.userId) ? await takeOverOldPilot(req.body.userId, hash) : null;
      if (old && old !== 'wallet') {
        await welcome(old);
        return;
      }
      if ((await countNewPilots(addressOf(req))).count > NEW_PILOTS_PER_HOUR) {
        res.status(429).json({ success: false, message: 'Too many new pilots from this address. Try again later.' });
        return;
      }
      await welcome(await createGuest(hash), { walletNeeded: old === 'wallet' });
    } catch (error) {
      console.error('Auth error:', error);
      res.status(500).json({ success: false, message: 'Authentication failed' });
    }
  });

  // Links a wallet to a pilot, or signs this browser in to the pilot that already owns it.
  // Both need a signature: a wallet address is public, so it proves nothing by itself.
  router.post('/wallet/bind', asPilot('Failed to bind wallet', async (req, res, pilot) => {
    const { walletAddress, signature, issuedAt } = req.body;
    if (typeof walletAddress !== 'string' || !ethers.isAddress(walletAddress)) {
      res.status(400).json({ success: false, message: 'Missing or invalid walletAddress' });
      return;
    }
    if (!provesWalletOwnership(walletAddress, publicIdOf(pilot.id), issuedAt, signature)) {
      res.status(401).json({ success: false, message: 'Sign the message in your wallet to link it' });
      return;
    }

    const address = ethers.getAddress(walletAddress);
    const owner = await prisma.user.findFirst({
      where: { walletAddress: { in: [address, address.toLowerCase()] } },
      include: { ship: true },
    });
    if (owner) {
      await prisma.pilotKey.update({ where: { hash: keyHashOf(req)! }, data: { userId: owner.id } });
      res.json({ success: true, ...withProgress(owner, await progressOf(prisma, owner.id, new Date())) });
      return;
    }
    const unfinished = await openForOtherWallet(pilot.id, address);
    if (unfinished) {
      res.status(409).json({ success: false, message: finishFirst(unfinished) });
      return;
    }
    const user = await prisma.user.update({ where: { id: pilot.id }, data: { walletAddress: address }, include: { ship: true } });
    res.json({ success: true, user: toOwnProfile(user) });
  }));

  router.post('/tickets', asPilot('No tickets right now', async (req, res, pilot) => {
    res.json({ success: true, ...(await issueTickets(pilot.id, req.body.count)) });
  }));

  // Saves one finished run. Sending the same run twice is safe: its id is the key of the saved row.
  router.post('/user/sync', asPilot('Sync failed', async (req, res, pilot) => {
    const { runId } = req.body;
    if (pilot.banned) {
      res.status(403).json({ success: false, message: 'This pilot is banned' });
      return;
    }
    const [config, saved, ticket] = await Promise.all([
      getGameConfig(),
      isUuid(runId) ? prisma.gameSession.findUnique({ where: { id: runId }, select: { userId: true } }) : null,
      isUuid(runId) ? prisma.runTicket.findUnique({ where: { id: runId } }) : null,
    ]);
    if (saved) {
      if (saved.userId === pilot.id) res.json({ success: true, duplicate: true, user: toOwnProfile(pilot) });
      else res.status(400).json({ success: false, message: 'Invalid runId' });
      return;
    }
    if (config.maintenanceMode) {
      res.status(503).json({ success: false, message: 'Scores are paused for maintenance. Try again later.' });
      return;
    }

    const flown = ticket && ticket.userId !== pilot.id ? 'This ticket belongs to another pilot' : readRun(req.body, ticket, pilot);
    if (typeof flown === 'string') {
      res.status(400).json({ success: false, message: flown });
      return;
    }
    const tooEarly = () => res.status(429).json({ success: false, message: 'This run is longer than the time that has passed. Try again later.' });
    if (airtimeLeft(pilot) < flown.seconds) {
      tooEarly();
      return;
    }
    if ((await countReplays(pilot.id)).count > REPLAYS_PER_MINUTE) {
      res.status(429).json({ success: false, message: 'Too many runs at once. Try again in a minute.' });
      return;
    }
    const run = flyAgain(flown);
    if (!run) {
      // A forged run costs its air time too, so the server cannot be kept busy with them.
      const airtimeSeconds = airtimeLeft(pilot) - flown.seconds;
      await prisma.user.update({ where: { id: pilot.id }, data: { airtimeSeconds, airtimeAt: new Date() } });
      res.status(400).json({ success: false, message: 'The steering does not lead to this result' });
      return;
    }

    const score = scoreOf(run);
    let coins = run.coins;
    let xp = xpOf(score);
    let at = new Date();
    let missions: string[] = [];
    let progress: Progress;
    const updated = await prisma.$transaction(async (tx) => {
      // One run at a time per pilot, so air time cannot be used and a mission cannot be paid twice.
      await lockPilot(tx, pilot.id);
      if (await tx.gameSession.findUnique({ where: { id: flown.runId }, select: { id: true } })) return 'duplicate';
      const current = await tx.user.findUniqueOrThrow({ where: { id: pilot.id } });
      at = new Date();
      const airtime = airtimeLeft(current, at.getTime());
      if (airtime < flown.seconds) return 'early';

      const before = await progressOf(tx, pilot.id, at);
      progress = afterRun(before, run, dayOf(at.getTime()));
      const done = completed(before, progress);
      missions = done.map(({ id }) => id);
      coins = done.reduce((sum, mission) => sum + mission.coins, run.coins);
      xp = done.reduce((sum, mission) => sum + mission.xp, xpOf(score));
      await tx.gameSession.create({
        data: {
          id: flown.runId, userId: pilot.id, distance: run.distance, score, cargoCollected: run.cargoCollected,
          coinsEarned: coins, xpEarned: xp, seconds: run.timeSurvived, createdAt: at,
        },
      });
      await enterRuns(tx, Prisma.sql`"id" = ${flown.runId}`);
      await tx.runTicket.deleteMany({ where: { id: flown.runId } });
      return tx.user.update({
        where: { id: pilot.id },
        data: {
          coins: { increment: coins },
          xp: { increment: xp },
          highScore: Math.max(current.highScore, score),
          airtimeSeconds: airtime - flown.seconds,
          airtimeAt: at,
        },
        include: { ship: true },
      });
    }, PATIENT);

    if (updated === 'early') {
      tooEarly();
      return;
    }
    if (updated === 'duplicate') {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
      res.json({ success: true, duplicate: true, user: toOwnProfile(user) });
      return;
    }
    io.emit('runFinished', {
      id: publicIdOf(pilot.id),
      username: updated.username,
      xp,
      highScore: score,
      season: seasonOf(at),
      paint: updated.paint,
      at: at.toISOString(),
    });
    res.json({ success: true, score, missions, ...withProgress(updated, progress!) });
  }));

  // What only the achievements need. Everything else about the pilot came with the sign-in.
  router.get('/records', asPilot('Could not load the records', async (_req, res, pilot) => {
    res.json({ success: true, ...(await honoursOf(prisma, pilot.id, new Date())) });
  }));

  router.post('/user/rename', asPilot('Failed to rename', async (req, res, pilot) => {
    const username = cleanUsername(req.body.newName);
    if (!username) {
      res.status(400).json({ success: false, message: 'Use 3 to 20 letters, numbers, spaces, dots, dashes or underscores.' });
      return;
    }
    try {
      const user = await prisma.user.update({
        where: { id: pilot.id },
        data: { username, usernameLowercase: username.toLowerCase() },
        include: { ship: true },
      });
      res.json({ success: true, user: toOwnProfile(user) });
    } catch (error) {
      if (!isPrismaError(error, 'P2002')) throw error;
      res.status(400).json({ success: false, message: 'Name already taken' });
    }
  }));

  return router;
}
