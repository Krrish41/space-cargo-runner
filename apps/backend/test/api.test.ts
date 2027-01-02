/**
 * API tests against a real Postgres database.
 *
 * Every table is emptied first, so this uses its own throwaway database (`npm run test:db`)
 * and never the one from .env. It refuses to run unless the database name ends in "_test".
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, mock, test } from 'node:test';
import { ethers } from 'ethers';
import { io as connectLive } from 'socket.io-client';
import { autopilot, fly as flyWith } from '../../../e2e/autopilot';
import { afterRun, completed, dailyGoals, dayOf, LONG_WAY, MOST_MISSION_COINS, noProgress } from '../../../packages/shared/src/missions';
import { BURN_ADDRESS, PAINTS } from '../../../packages/shared/src/paints';
import * as shared from '../../../packages/shared/src/scoring';
import type { LeaderboardEntry as Entry } from '../../../packages/shared/src/types';
import { CONTRACT_ADDRESS as contract } from '../../frontend/src/contracts/SpaceCargoToken';
import type { RunTotals } from '../src/lib/runs';
import type { Direction, RunSetup, Simulation } from '../src/lib/sim';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres:test@127.0.0.1:55439/scr_test';
const databaseName = new URL(process.env.DATABASE_URL).pathname.slice(1);
if (!databaseName.endsWith('_test')) {
  throw new Error(`Refusing to run: these tests empty the database, and "${databaseName}" does not end in "_test".`);
}

interface Payment { hash: string; token: string; from: string; to: string; value: bigint; status: string; mined: boolean; listed: boolean }
/** Transfers on the stand-in chain. Only those that are `listed` are known to the explorer. */
let payments: Payment[] = [];
const inTopic = (address: string) => ethers.zeroPadValue(address, 32);
const receiptOf = (hash: string) => {
  const paid = payments.find((payment) => payment.hash === hash);
  if (!paid?.mined) return null;
  const topics = [ethers.id('Transfer(address,address,uint256)'), inTopic(paid.from), inTopic(paid.to)];
  return { status: paid.status, logs: paid.status === '0x1' ? [{ address: paid.token, topics, data: ethers.toBeHex(paid.value, 32) }] : [] };
};

// A stand-in for the blockchain node that answers nonces(address) and receipts, and for the explorer.
let chainNonce = 0;
let chainUp = true;
/** False as if nobody had deployed the contract: the node then answers with nothing. */
let contractThere = true;
const rpc = http.createServer((req, res) => {
  if (req.method === 'GET') {
    const result = payments.filter(({ listed }) => listed).map(({ hash, from, to, value }) => ({ hash, from: from.toLowerCase(), to: to.toLowerCase(), value: String(value) }));
    res.end(JSON.stringify({ message: 'OK', result }));
    return;
  }
  let body = '';
  req.on('data', (part) => (body += part));
  req.on('end', () => {
    if (!chainUp) {
      res.writeHead(500).end();
      return;
    }
    const answer = (call: { id: number; method: string; params: string[] }) => ({
      jsonrpc: '2.0',
      id: call.id,
      result: call.method === 'eth_chainId' ? '0x22' : call.method === 'eth_getTransactionReceipt' ? receiptOf(call.params[0]) : !contractThere ? '0x' : ethers.zeroPadValue(ethers.toBeHex(chainNonce), 32),
    });
    const parsed = JSON.parse(body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(answer) : answer(parsed)));
  });
});

const signer = ethers.Wallet.createRandom();

let base = '';
let live: import('socket.io').Server;
let close: () => Promise<void>;
let prisma: typeof import('../src/lib/prisma').prisma;
let runs: typeof import('../src/lib/runs');
let link: typeof import('../src/lib/walletLink');
let seasons: typeof import('../src/lib/seasons');
let sim: typeof import('../src/lib/sim');
let ip = 1;

before(async () => {
  await new Promise<void>((done) => rpc.listen(0, '127.0.0.1', done));
  const node = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    RPC_URL: node,
    EXPLORER_URL: node,
    GAME_SERVER_PRIVATE_KEY: signer.privateKey,
    CHAIN_ID: '34',
    ADMIN_PASSWORD: 'test-password',
    ADMIN_TOKEN_SECRET: 'test-secret',
  });
  ({ prisma } = await import('../src/lib/prisma'));
  runs = await import('../src/lib/runs');
  link = await import('../src/lib/walletLink');
  seasons = await import('../src/lib/seasons');
  sim = await import('../src/lib/sim');
  const { server, io } = (await import('../src/app')).createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  live = io;
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  close = async () => {
    await io.close();
    rpc.closeAllConnections();
    rpc.close();
    await prisma.$disconnect();
  };
});

after(() => close());

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "RewardClaim", "GameSession", "Ship", "User", "GameConfig", "HitCount" CASCADE');
  const { updateGameConfig } = await import('../src/lib/config');
  await updateGameConfig({ maintenanceMode: false });
  chainNonce = 0;
  chainUp = true;
  contractThere = true;
  payments = [];
  ip += 1; // each test gets its own rate-limit bucket
});

type Headers = Record<string, string>;

async function call(method: string, path: string, body?: unknown, headers: Headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ip}`, ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const post = (path: string, body: unknown, headers?: Headers) => call('POST', path, body, headers);
const get = (path: string, headers?: Headers) => call('GET', path, undefined, headers);
const adminHeaders = async () => ({ authorization: `Bearer ${(await post('/admin/login', { password: 'test-password' })).body.token}` });

/** What a browser sends to be recognised: a random key it made itself. */
const newKey = (): Headers => ({ authorization: `Bearer ${crypto.randomBytes(32).toString('base64url')}` });

async function newPilot() {
  const key = newKey();
  const { user } = (await post('/auth', {}, key)).body;
  // Enough for the runs of one test, so that it need not wait.
  await prisma.user.update({ where: { id: user.id }, data: { airtimeSeconds: 300 } });
  return { ...user, key } as { id: string; publicId: string; username: string; ship: { shieldLevel: number }; key: Headers };
}
type Pilot = Awaited<ReturnType<typeof newPilot>>;
/** A pilot whose withdrawals need no approval because of its age. */
async function oldPilot() {
  const pilot = await newPilot();
  await prisma.user.update({ where: { id: pilot.id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
  return pilot;
}
const stored = (pilot: Pilot) => prisma.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
const setCoins = (pilot: Pilot, coins: number) => prisma.user.update({ where: { id: pilot.id }, data: { coins } });

const drift = (): Direction => 0;

/** Flies a run with this seed, and returns what a browser would send. */
function fly(seed: number, runId: string = crypto.randomUUID(), more: Partial<RunSetup> = {}, steer: (run: Simulation) => Direction = autopilot) {
  const setup = { rules: sim.RULES_VERSION, seed, width: 1280, height: 800, shieldLevel: 1, fuelLevel: 1, gold: false, speedScale: 1, spawnScale: 1, ...more };
  const { totals, ticks, steering } = flyWith(setup, steer);
  const { speedScale: _speed, spawnScale: _spawn, ...sent } = setup;
  return { totals, body: { ...sent, runId, ticks, steering } };
}

/** A ticket with a chosen seed, as if the server had drawn it. */
async function ticketFor(pilot: Pilot, seed: number) {
  const ticket = await prisma.runTicket.create({ data: { userId: pilot.id, seed, speedScale: 1, spawnScale: 1 } });
  return ticket.id;
}
async function flyWithTicket(pilot: Pilot, seed: number, steer?: typeof drift) {
  const run = fly(seed, await ticketFor(pilot, seed), {}, steer);
  return { ...run, response: await post('/user/sync', run.body, pilot.key) };
}
/** The first seed whose run fits, so a test does not depend on luck. */
function findSeed(fits: (totals: RunTotals) => boolean, steer?: typeof drift): number {
  for (let seed = 1; seed < 1000; seed += 1) if (fits(fly(seed, '', {}, steer).totals)) return seed;
  throw new Error('No seed fits');
}

/** The credits of a new pilot after these runs, with the missions of today, as the browser counts them. */
function coinsAfter(...flown: RunTotals[]): number {
  const today = dayOf(Date.now());
  let progress = noProgress(today);
  return flown.reduce((coins, run) => {
    const before = progress;
    progress = afterRun(before, run, today);
    return completed(before, progress).reduce((sum, mission) => sum + mission.coins, coins + run.coins);
  }, 0);
}

async function linkWallet(pilot: Pilot, wallet = ethers.Wallet.createRandom() as ethers.HDNodeWallet) {
  const issuedAt = Date.now();
  const signature = await wallet.signMessage(link.walletLinkMessage(wallet.address, pilot.publicId, issuedAt));
  return { wallet, response: await post('/wallet/bind', { walletAddress: wallet.address, issuedAt, signature }, pilot.key) };
}

test('a connection stays open longer than the proxy in front of the server uses it again', async () => {
  const answer = await fetch(`${base}/health`);
  const seconds = Number(/timeout=(\d+)/.exec(answer.headers.get('keep-alive') ?? '')?.[1]);
  assert.ok(seconds > 75, `closed after ${seconds} seconds`);
});

test('a browser key makes one pilot and keeps finding it', async () => {
  const pilot = await newPilot();
  assert.match(pilot.username, /^guest_/);
  assert.equal(pilot.ship.shieldLevel, 1);
  assert.equal((await post('/auth', {}, pilot.key)).body.user.id, pilot.id);

  const key = newKey();
  const twice = await Promise.all([1, 2, 3].map(() => post('/auth', {}, key)));
  assert.equal(new Set(twice.map((res) => res.body.user.id)).size, 1);
  assert.equal(await prisma.user.count(), 2);
  const keys = await prisma.pilotKey.findMany();
  assert.ok(keys.every((row) => !pilot.key.authorization.includes(row.hash)), 'only hashes are stored');
});

test('a pilot id opens nothing', async () => {
  const victim = await newPilot();
  await setCoins(victim, 1000);
  const thief = await newPilot();
  assert.notEqual((await post('/auth', { userId: victim.id }, newKey())).body.user.id, victim.id);
  assert.equal((await post('/auth', { userId: victim.id })).status, 426);
  for (const [path, body] of [
    ['/user/rename', { newName: 'Stolen' }], ['/ship/upgrade', { stat: 'shield' }], ['/rewards/sign', { amount: 500 }],
    ['/user/sync', {}], ['/tickets', { count: 1 }], ['/wallet/bind', {}],
  ] as const) {
    assert.equal((await post(path, { userId: victim.id, ...body })).status, 401, path);
    await post(path, { userId: victim.id, ...body }, thief.key);
  }
  const after = await stored(victim);
  assert.deepEqual([after.coins, after.username, after.ship?.shieldLevel], [1000, victim.username, 1]);
});

test('a pilot from before keys is taken over once, and its withdrawal is reviewed', async () => {
  const old = await prisma.user.create({ data: { username: 'Veteran', usernameLowercase: 'veteran', coins: 500, ship: { create: { shieldLevel: 3 } } } });
  const [mine, other] = [newKey(), newKey()];
  const both = await Promise.all([post('/auth', { userId: old.id }, mine), post('/auth', { userId: old.id }, other)]);
  assert.equal(both.filter((res) => res.body.user.id === old.id).length, 1);
  assert.notEqual((await post('/auth', { userId: old.id }, newKey())).body.user.id, old.id);

  const key = both[0].body.user.id === old.id ? mine : other;
  const pilot = { ...(await post('/auth', {}, key)).body.user, key } as Pilot;
  assert.equal(pilot.ship.shieldLevel, 3);
  await prisma.pilotKey.deleteMany({ where: { userId: old.id } });
  assert.notEqual((await post('/auth', { userId: old.id }, newKey())).body.user.id, old.id, 'also not after its key moved on to another pilot');
  await prisma.pilotKey.create({ data: { userId: old.id, hash: crypto.createHash('sha256').update(key.authorization.slice(7)).digest('hex') } });
  await linkWallet(pilot);
  assert.equal((await post('/rewards/sign', { amount: 200 }, key)).body.review, true);
});

test('a pilot from before keys who has a wallet comes back only with a signature from it', async () => {
  const wallet = ethers.Wallet.createRandom() as ethers.HDNodeWallet;
  const old = await prisma.user.create({ data: { username: 'Rich', usernameLowercase: 'rich', coins: 900, walletAddress: wallet.address, ship: { create: {} } } });
  const key = newKey();
  const visit = (await post('/auth', { userId: old.id }, key)).body;
  assert.equal(visit.walletNeeded, true);
  assert.notEqual(visit.user.id, old.id);
  const { response } = await linkWallet({ ...visit.user, key }, wallet);
  assert.equal(response.body.user.id, old.id);
  assert.equal((await post('/auth', {}, key)).body.user.id, old.id);
});

test('one address cannot make pilots without end', async () => {
  let last = 0;
  for (let i = 0; i < 61; i += 1) last = (await post('/auth', {}, newKey())).status;
  assert.equal(last, 429);
});

test('a run is played again by the server and saved once', async () => {
  const pilot = await newPilot();
  const { tickets } = (await post('/tickets', { count: 3 }, pilot.key)).body;
  assert.equal(tickets.length, 3);
  const { totals, body } = fly(tickets[0].seed, tickets[0].id);
  // Whatever the browser claims, only the steering counts.
  const first = await post('/user/sync', { ...body, distance: 999_999, coins: 99_999, score: 1e9, seed: 1 }, pilot.key);
  assert.equal(first.status, 200, first.body.message);
  assert.equal(first.body.score, runs.scoreOf(totals));
  assert.equal(first.body.user.highScore, runs.scoreOf(totals));
  const saved = await stored(pilot);
  assert.equal(saved.coins, coinsAfter(totals));

  const retry = await post('/user/sync', body, pilot.key);
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.user.coins, saved.coins);
  assert.equal(await prisma.gameSession.count(), 1);
  assert.equal(await prisma.runTicket.count(), 2);
});

test('the same run sent many times at once is credited once', async () => {
  const pilot = await newPilot();
  const seed = findSeed((totals) => totals.coins > 0, drift);
  const { totals, body } = fly(seed, await ticketFor(pilot, seed), {}, drift);
  const all = await Promise.all(Array.from({ length: 6 }, () => post('/user/sync', body, pilot.key)));
  assert.ok(all.every((res) => res.status === 200));
  assert.equal((await stored(pilot)).coins, coinsAfter(totals));
});

test('forged runs are refused', async () => {
  const pilot = await newPilot();
  const seed = findSeed((totals) => totals.coins >= 100);
  const other = await newPilot();
  const { body } = fly(seed, await ticketFor(pilot, seed));
  const upgraded = fly(seed, body.runId, { shieldLevel: 9 }).body;
  const forged: [string, Record<string, unknown>][] = [
    ['other steering', { ...body, steering: '5<9>5|' }],
    ['broken steering', { ...body, steering: 'x'.repeat(50) }],
    ['no steering', { ...body, steering: undefined }],
    ['one tick less', { ...body, ticks: body.ticks - 1 }],
    ['one tick more', { ...body, ticks: body.ticks + 1 }],
    ['never ends', { ...body, ticks: 10_000_000 }],
    ['upgrades it does not have', upgraded],
    ['another window size', { ...body, width: 900 }],
    ['an endless playing field', { ...body, width: 1_000_000 }],
    ['rules from before steering was recorded', { ...body, rules: 0 }],
    ['rules that do not exist yet', { ...body, rules: sim.RULES_VERSION + 1 }],
    ['the rules of another version than it was flown by', { ...body, rules: sim.OLDEST_RULES }],
    ['no id', { ...body, runId: 'abc' }],
    ['only numbers, as old versions sent them', { runId: body.runId, distance: 600, coins: 40, cargoCollected: 4, timeSurvived: 18 }],
  ];
  for (const [what, run] of forged) {
    await prisma.user.update({ where: { id: pilot.id }, data: { airtimeSeconds: 300 } });
    assert.equal((await post('/user/sync', run, pilot.key)).status, 400, what);
  }
  await prisma.user.update({ where: { id: pilot.id }, data: { airtimeSeconds: 300, airtimeAt: new Date() } });
  await post('/user/sync', { ...body, ticks: body.ticks + 1 }, pilot.key);
  assert.ok((await stored(pilot)).airtimeSeconds < 300 - body.ticks / 60 + 5, 'a forged run costs its air time');
  assert.equal((await post('/user/sync', body, other.key)).status, 400, 'the ticket of another pilot');
  assert.equal((await stored(pilot)).coins, 0);
  assert.equal((await post('/user/sync', body, pilot.key)).status, 200, 'the honest run still counts');
});

test('a run by the rules before the last update still counts', async () => {
  const pilot = await newPilot();
  const seed = findSeed((totals) => totals.coins > 0, drift);
  const { totals, body } = fly(seed, await ticketFor(pilot, seed), { rules: sim.OLDEST_RULES, width: 412, height: 839 }, drift);
  const { status, body: answer } = await post('/user/sync', body, pilot.key);
  assert.equal(status, 200, answer.message);
  assert.equal(answer.score, runs.scoreOf(totals));
});

test('a first run without a ticket counts only for a new pilot', async () => {
  const pilot = await newPilot();
  assert.equal((await post('/user/sync', fly(1, undefined, {}, drift).body, pilot.key)).status, 200);
  await prisma.user.update({ where: { id: pilot.id }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
  assert.equal((await post('/user/sync', fly(1, undefined, {}, drift).body, pilot.key)).status, 400);
});

test('a run that was played by a program in advance pays a new pilot nothing at once', async () => {
  const key = newKey();
  await post('/auth', {}, key);
  const long = fly(findSeed((totals) => totals.timeSurvived > 100));
  assert.equal((await post('/user/sync', long.body, key)).status, 429, 'a new pilot has one minute of air time');
  const pilot = await newPilot();
  assert.equal((await post('/user/sync', long.body, pilot.key)).status, 200);
  await linkWallet(pilot);
  await setCoins(pilot, 500);
  assert.equal((await post('/rewards/sign', { amount: 200 }, pilot.key)).body.review, true);
});

test('nobody can hand in more play than time has passed', async () => {
  const pilot = await newPilot();
  const seed = findSeed((totals) => totals.timeSurvived > 160 && totals.timeSurvived < 200);
  const answers = [];
  for (let i = 0; i < 3; i += 1) answers.push((await flyWithTicket(pilot, seed)).response.status);
  assert.deepEqual(answers, [200, 429, 429]); // 429, so the browser keeps the run and tries again
  await prisma.user.update({ where: { id: pilot.id }, data: { airtimeAt: new Date(Date.now() - 200_000) } });
  assert.equal((await flyWithTicket(pilot, seed)).response.status, 200);

  await prisma.user.update({ where: { id: pilot.id }, data: { airtimeAt: new Date(), airtimeSeconds: 250 } });
  const atOnce = await Promise.all([1, 2, 3].map(() => flyWithTicket(pilot, seed)));
  assert.equal(atOnce.filter(({ response }) => response.status === 200).length, 1);
});

test('difficulty comes from the ticket, and old tickets are cleared away', async () => {
  const pilot = await newPilot();
  await call('PUT', '/admin/config', { difficultySpeedScale: 2, difficultySpawnScale: 1.5 }, await adminHeaders());
  const [ticket] = (await post('/tickets', { count: 1 }, pilot.key)).body.tickets;
  assert.deepEqual([ticket.speedScale, ticket.spawnScale], [2, 1.5]);
  const easy = fly(ticket.seed, ticket.id);
  assert.equal((await post('/user/sync', easy.body, pilot.key)).status, 400);
  await prisma.user.update({ where: { id: pilot.id }, data: { airtimeSeconds: 300 } });
  const real = fly(ticket.seed, ticket.id, { speedScale: 2, spawnScale: 1.5 });
  assert.equal((await post('/user/sync', real.body, pilot.key)).status, 200);

  for (let i = 0; i < 6; i += 1) await post('/tickets', { count: 500 }, pilot.key);
  assert.equal(await prisma.runTicket.count(), 60);
  await call('PUT', '/admin/config', { difficultySpeedScale: 1, difficultySpawnScale: 1 }, await adminHeaders());
});

test('a lower score does not replace the high score, and the steps of the long way are paid once', async () => {
  const pilot = await newPilot();
  await prisma.user.update({ where: { id: pilot.id }, data: { airtimeSeconds: 3600 } });
  const good = findSeed((totals) => totals.distance >= 750 && totals.cargoCollected >= 12);
  const first = await flyWithTicket(pilot, good);
  const steps = (missions: string[]) => missions.filter((id) => LONG_WAY.some((step) => step.id === id));
  assert.ok(steps(first.response.body.missions).includes('mission-distance') && steps(first.response.body.missions).includes('mission-cargo'));
  assert.equal(first.response.body.user.coins, coinsAfter(first.totals));
  const second = await flyWithTicket(pilot, good);
  assert.deepEqual(steps(second.response.body.missions), []);
  assert.equal(second.response.body.user.coins, coinsAfter(first.totals, first.totals));

  const short = await flyWithTicket(pilot, findSeed((totals) => totals.distance < 700, drift), drift);
  assert.equal(short.response.body.user.highScore, runs.scoreOf(first.totals));
});

/** Saves a run of this pilot as if it had been flown at that time. */
const savedRun = (pilot: Pilot, createdAt: Date, more = {}) => prisma.gameSession.create({ data: { userId: pilot.id, createdAt, ...more } });

test('the missions of the day are paid once, also with two runs at the same moment', async () => {
  const today = dayOf(Date.now());
  const pilot = await newPilot();
  await prisma.user.update({ where: { id: pilot.id }, data: { airtimeSeconds: 3600 } });
  // All but one of every mission of today, so each of the two runs would complete what is added up.
  const [far, cargo, third] = dailyGoals(today);
  const added = third.field === 'runs' ? third.target - 1 : 1;
  const midnight = new Date(today * 86_400_000);
  for (let i = 0; i < added; i += 1) await savedRun(pilot, midnight, i ? {} : { cargoCollected: cargo.target - 1, distance: far.target - 1, seconds: 1 });
  const seed = findSeed((totals) => totals.cargoCollected > 1 && totals.distance >= far.target && totals.timeSurvived >= 50);
  const both = await Promise.all([flyWithTicket(pilot, seed), flyWithTicket(pilot, seed)]);
  const paid = both.flatMap(({ response }) => response.body.missions as string[]);
  assert.equal(new Set(paid).size, paid.length, `paid twice: ${paid}`);
  assert.ok(paid.includes(far.id) && paid.includes(cargo.id));
  const bonus = [...dailyGoals(today), ...LONG_WAY].filter(({ id }) => paid.includes(id)).reduce((sum, { coins }) => sum + coins, 0);
  assert.equal((await stored(pilot)).coins, 2 * both[0].totals.coins + bonus);

  const { progress, now } = (await post('/auth', {}, pilot.key)).body;
  assert.deepEqual([progress.day, progress.today.runs, progress.today.cargo], [today, added + 2, cargo.target - 1 + 2 * both[0].totals.cargoCollected]);
  assert.ok(Math.abs(now - Date.now()) < 5000);
});

test('a new day begins at midnight in UTC, and only what was flown since counts for it', async () => {
  const pilot = await newPilot();
  const midnight = dayOf(Date.now()) * 86_400_000;
  await savedRun(pilot, new Date(midnight - 1), { distance: 9000, cargoCollected: 80, seconds: 100 });
  await savedRun(pilot, new Date(midnight), { distance: 10, cargoCollected: 1, seconds: 2 });
  const { today, ever } = (await post('/auth', {}, pilot.key)).body.progress;
  assert.deepEqual(today, { runs: 1, distance: 10, cargo: 1, seconds: 2, bestDistance: 10, bestCargo: 1, bestSeconds: 2 });
  assert.deepEqual(ever, { runs: 2, distance: 9010, cargo: 81, seconds: 102, bestDistance: 9000, bestCargo: 80, bestSeconds: 100 });
});

test('every day has three missions worth at most 150 credits, and the same three only after 60 days', () => {
  const days = Array.from({ length: 60 }, (_, i) => dailyGoals(dayOf(Date.now()) + i));
  for (const goals of days) {
    assert.ok(goals.length === 3 && goals.reduce((sum, { coins }) => sum + coins, 0) <= 150);
    assert.ok(goals.some(({ field }) => field.startsWith('best')) && goals.some(({ field }) => !field.startsWith('best')));
  }
  assert.equal(new Set(days.map((goals) => goals.map(({ id }) => id).join())).size, 60);
  const all = completed(noProgress(1), afterRun(noProgress(1), { distance: 1e6, cargoCollected: 1e6, timeSurvived: 1e6 }, 1));
  assert.ok(all.reduce((sum, { coins }) => sum + coins, 0) <= MOST_MISSION_COINS);
});

test('the records name the best place at the end of a season, and the finished withdrawals', async () => {
  const [pilot, ...others] = await Promise.all(Array.from({ length: 12 }, newPilot));
  const records = async () => {
    const { bestPlace, withdrawals } = (await get('/records', pilot.key)).body;
    return [bestPlace, withdrawals];
  };
  assert.deepEqual(await records(), [null, 0]);
  const enter = (who: Pilot, seasonId: number, score: number, updatedAt = new Date(0)) => prisma.seasonScore.create({ data: { userId: who.id, seasonId, score, updatedAt } });
  await enter(pilot, seasons.seasonOf(new Date()), 900);
  assert.equal((await records())[0], null, 'the season that is running has no end yet');
  await enter(pilot, 202611, 100, new Date(5));
  await Promise.all(others.map((other, i) => enter(other, 202611, 101 + i)));
  assert.equal((await records())[0], 11, 'nobody counts further than ten');
  await enter(pilot, 202612, 100, new Date(5));
  await enter(others[0], 202612, 200);
  await enter(others[1], 202612, 100);
  await enter(others[2], 202612, 100, new Date(9));
  assert.equal((await records())[0], 3, 'of two equal scores the earlier one is in front');
  await prisma.user.update({ where: { id: others[0].id }, data: { banned: true } });
  assert.equal((await records())[0], 2);
  const claim = { userId: pilot.id, walletAddress: contract, amount: 100, nonce: 0, signature: '' };
  await prisma.rewardClaim.createMany({ data: [{ ...claim, claimed: true }, { ...claim, claimed: true, status: 'rejected' }, claim] });
  assert.equal((await records())[1], 1);
  assert.equal((await get('/records')).status, 401);
});

test('banned pilots cannot save runs and leave the leaderboard and feed', async () => {
  const pilot = await newPilot();
  await flyWithTicket(pilot, 1);
  const admin = await adminHeaders();
  assert.equal((await post(`/admin/users/${pilot.id}/ban`, { banned: true }, admin)).body.banned, true);
  assert.equal((await flyWithTicket(pilot, 2)).response.status, 403);
  for (const period of ['allTime', 'weekly', 'season']) assert.equal((await get(`/leaderboard?period=${period}`)).body.leaderboard.length, 0, period);
  assert.equal((await get('/feed')).body.feed.length, 0);
});

test('public data never contains the pilot id or the payout limits', async () => {
  const pilot = await newPilot();
  const emit = mock.method(live, 'emit');
  const { totals } = await flyWithTicket(pilot, 1);
  emit.mock.restore();
  const [event, message] = emit.mock.calls[0].arguments;
  assert.deepEqual([event, message.id, message.highScore, message.season], ['runFinished', pilot.publicId, runs.scoreOf(totals), seasons.seasonOf(new Date())]);
  assert.ok(!JSON.stringify(message).includes(pilot.id));
  const [feed, config, ...boards] = await Promise.all([
    get('/feed'), get('/config'), get('/leaderboard'), get('/leaderboard?period=weekly'), get('/leaderboard?period=season'),
  ]);
  for (const page of [feed, config, ...boards]) assert.ok(!JSON.stringify(page.body).includes(pilot.id));
  for (const { body } of boards) {
    assert.deepEqual(body.leaderboard.map((entry: Entry) => [entry.id, entry.highScore]), [[pilot.publicId, runs.scoreOf(totals)]], body.period);
  }
  assert.equal(feed.body.feed[0].highScore, runs.scoreOf(totals));
  assert.ok(!/instantPayout/.test(JSON.stringify(config.body)));
});

test('the season board has the best run of each pilot, and of two equal ones the earlier is in front', async () => {
  const [first, second] = [await newPilot(), await newPilot()];
  const good = findSeed((totals) => totals.distance >= 750);
  const { totals } = await flyWithTicket(first, good);
  await flyWithTicket(second, good);
  await flyWithTicket(first, findSeed((other) => other.distance < 700, drift), drift);
  const { season, leaderboard } = (await get('/leaderboard?period=season')).body;
  assert.deepEqual(leaderboard.map((entry: Entry) => [entry.id, entry.highScore]), [first, second].map((pilot) => [pilot.publicId, runs.scoreOf(totals)]));
  assert.deepEqual([season.id, season.lastWinner], [seasons.seasonOf(new Date()), null]);
  assert.ok(season.secondsLeft > 0 && season.secondsLeft <= 31 * 86_400);
  assert.equal((await get('/leaderboard?period=season&limit=1')).body.leaderboard.length, 1);
});

test('a new season starts empty and names the winner of the last one', async () => {
  const [winner, cheat] = [await newPilot(), await newPilot()];
  await prisma.user.update({ where: { id: cheat.id }, data: { banned: true } });
  const lastMonth = new Date();
  lastMonth.setUTCDate(0); // the day before the first
  for (const [pilot, score] of [[winner, 700], [cheat, 900]] as const) {
    await prisma.seasonScore.create({ data: { seasonId: seasons.seasonOf(lastMonth), userId: pilot.id, score, updatedAt: lastMonth } });
  }
  const { season, leaderboard } = (await get('/leaderboard?period=season')).body;
  assert.deepEqual([leaderboard, season.lastWinner], [[], { username: winner.username, highScore: 700 }]);
});

test('runs that were saved without a season are entered when the server starts, however often it does', async () => {
  const pilot = await newPilot();
  for (const [createdAt, score] of [
    ['2025-11-30T23:59:59.999Z', 900], // two months ago
    ['2025-12-01T00:00:00.000Z', 300], ['2025-12-31T23:59:59.999Z', 500],
    ['2026-01-01T00:00:00.000Z', 200], ['2026-01-02T00:00:00.000Z', 200],
    ['2026-01-03T00:00:00.000Z', 0], // from before scores were saved
  ] as const) await prisma.gameSession.create({ data: { userId: pilot.id, score, createdAt } });
  const best = async () => (await prisma.seasonScore.findMany({ orderBy: { seasonId: 'asc' } })).map((row) => [row.seasonId, row.score, row.updatedAt.toISOString()]);
  for (let start = 1; start <= 2; start += 1) {
    await seasons.fillSeasons(new Date('2026-01-15T12:00:00Z'));
    assert.deepEqual(await best(), [[202512, 500, '2025-12-31T23:59:59.999Z'], [202601, 200, '2026-01-01T00:00:00.000Z']]);
  }
});

test('a run that the admin deletes leaves the season board, and the next best one takes its place', async () => {
  const pilot = await newPilot();
  const admin = await adminHeaders();
  const best = await flyWithTicket(pilot, findSeed((totals) => totals.distance >= 750));
  const next = await flyWithTicket(pilot, findSeed((totals) => totals.distance < 700, drift), drift);
  const shown = async () => (await get('/leaderboard?period=season')).body.leaderboard.map((entry: Entry) => entry.highScore);
  assert.deepEqual(await shown(), [runs.scoreOf(best.totals)]);
  assert.equal((await call('DELETE', `/admin/sessions/${best.body.runId}`, undefined, admin)).status, 200);
  assert.deepEqual(await shown(), [runs.scoreOf(next.totals)]);
  assert.equal((await call('DELETE', `/admin/sessions/${next.body.runId}`, undefined, admin)).status, 200);
  assert.deepEqual(await shown(), []);
});

test('maintenance mode refuses runs so the client keeps them for later', async () => {
  const pilot = await newPilot();
  await call('PUT', '/admin/config', { maintenanceMode: true }, await adminHeaders());
  assert.equal((await flyWithTicket(pilot, 1)).response.status, 503);
  assert.equal((await get('/config')).body.config.maintenanceMode, true);
});

test('rename checks the name', async () => {
  const [a, b] = [await newPilot(), await newPilot()];
  assert.equal((await post('/user/rename', { newName: '  Ace   One ' }, a.key)).body.user.username, 'Ace One');
  assert.equal((await post('/user/rename', { newName: 'ACE ONE' }, b.key)).body.message, 'Name already taken');
  assert.equal((await post('/user/rename', { newName: 'Jos\u00e9' }, a.key)).status, 200);
  assert.equal((await post('/user/rename', { newName: 'Jose\u0301' }, b.key)).body.message, 'Name already taken', 'the same name, written in another way');
  for (const newName of ['ab', '     ', '<b>hi</b>', 'x'.repeat(21), 42]) {
    assert.equal((await post('/user/rename', { newName }, b.key)).status, 400);
  }
});

test('upgrades cost credits and cannot be bought twice with the same credits', async () => {
  const pilot = await newPilot();
  assert.equal((await post('/ship/upgrade', { stat: 'shield' }, pilot.key)).body.message, 'Not enough credits');
  // Several rounds, because the requests do not always meet in the database.
  for (let level = 1; level <= 6; level += 1) {
    await setCoins(pilot, level * 150 + 10);
    const clicks = await Promise.all(Array.from({ length: 6 }, () => post('/ship/upgrade', { stat: 'shield' }, pilot.key)));
    assert.equal(clicks.filter((res) => res.status === 200).length, 1);
    const { coins, ship } = await stored(pilot);
    assert.deepEqual([coins, ship?.shieldLevel], [10, level + 1]);
  }
});

test('a wallet can only be linked by its owner', async () => {
  const [pilot, thief] = [await newPilot(), await newPilot()];
  const { wallet, response } = await linkWallet(pilot);
  assert.equal(response.body.user.walletAddress, wallet.address);

  const issuedAt = Date.now();
  const body = { walletAddress: wallet.address, issuedAt };
  assert.equal((await post('/wallet/bind', body, thief.key)).status, 401);
  const forged = await ethers.Wallet.createRandom().signMessage(link.walletLinkMessage(wallet.address, thief.publicId, issuedAt));
  assert.equal((await post('/wallet/bind', { ...body, signature: forged }, thief.key)).status, 401);
  const old = Date.now() - 3_600_000;
  const expired = await wallet.signMessage(link.walletLinkMessage(wallet.address, thief.publicId, old));
  assert.equal((await post('/wallet/bind', { ...body, issuedAt: old, signature: expired }, thief.key)).status, 401);

  // The owner on a new device gets the existing pilot back, and the first device stays signed in.
  const device = await newPilot();
  assert.equal((await linkWallet(device, wallet)).response.body.user.id, pilot.id);
  for (const key of [pilot.key, device.key]) assert.equal((await post('/auth', {}, key)).body.user.id, pilot.id);
});

test('a small withdrawal is signed for the contract at once, and an unused one is returned again', async () => {
  const pilot = await oldPilot();
  const { wallet } = await linkWallet(pilot);
  await setCoins(pilot, 500);

  const first = await post('/rewards/sign', { amount: 200 }, pilot.key);
  assert.equal(first.status, 200);
  assert.equal(first.body.remainingCoins, 300);
  const recovered = ethers.verifyTypedData(
    { name: 'SpaceCargoToken', version: '1', chainId: 34, verifyingContract: contract },
    { Reward: [{ name: 'player', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'nonce', type: 'uint256' }] },
    { player: wallet.address, amount: BigInt(first.body.tokenAmount), nonce: 0 },
    first.body.signature
  );
  assert.equal(recovered, signer.address);

  const again = await post('/rewards/sign', { amount: 300 }, pilot.key);
  assert.deepEqual([again.body.reissued, again.body.amount, again.body.remainingCoins], [true, 200, 300]);

  chainNonce = 1; // the player used the first signature
  const next = await post('/rewards/sign', { amount: 300 }, pilot.key);
  assert.deepEqual([next.body.reissued, next.body.remainingCoins], [false, 0]);
  assert.equal(await prisma.rewardClaim.count({ where: { claimed: true } }), 1);
});

test('withdrawals at the same moment take credits once, and failures take none', async () => {
  const pilot = await oldPilot();
  await linkWallet(pilot);
  await setCoins(pilot, 1000);

  chainUp = false;
  assert.equal((await post('/rewards/sign', { amount: 200 }, pilot.key)).status, 503);
  chainUp = true;
  for (const amount of [50, 150.5, 5000, 3e9, -200, '200']) assert.equal((await post('/rewards/sign', { amount }, pilot.key)).status, 400);
  assert.equal((await stored(pilot)).coins, 1000);

  await Promise.all([1, 2, 3, 4].map(() => post('/rewards/sign', { amount: 200 }, pilot.key)));
  assert.equal((await stored(pilot)).coins, 800);
  assert.equal(await prisma.rewardClaim.count(), 1);
});

test('a large withdrawal gets no signature before the admin approves it', async () => {
  const pilot = await oldPilot();
  await linkWallet(pilot);
  await setCoins(pilot, 5000);
  const admin = await adminHeaders();
  const claims = async () => (await get('/admin/claims', admin)).body.claims;
  const moderate = async (status: string, id: string) => (await post(`/admin/claims/${id}/moderate`, { status }, admin)).status;

  const asked = await post('/rewards/sign', { amount: 2000 }, pilot.key);
  assert.deepEqual([asked.body.review, asked.body.signature, asked.body.remainingCoins], [true, undefined, 3000]);
  assert.equal((await post('/rewards/sign', { amount: 100 }, pilot.key)).body.review, true, 'no way around it with a smaller one');
  assert.equal((await get('/rewards/open', pilot.key)).body.claim.status, 'pending');
  const [first] = await claims();
  assert.deepEqual([first.status, first.signed, first.note], ['pending', false, 'Over the daily limit of one pilot']);

  // Rejected: the credits come back, and there never was a signature to misuse.
  assert.equal(await moderate('rejected', first.id), 200);
  assert.equal(await moderate('approved', first.id), 409);
  assert.equal((await stored(pilot)).coins, 5000);
  assert.equal((await get('/rewards/open', pilot.key)).body.claim, null);

  // Approved, then signed: from here on it cannot be taken back.
  await post('/rewards/sign', { amount: 2000 }, pilot.key);
  const [second] = await claims();
  assert.equal(await moderate('approved', second.id), 200);
  const signed = await post('/rewards/sign', { amount: 2000 }, pilot.key);
  assert.ok(signed.body.signature);
  assert.equal(await moderate('rejected', second.id), 409);
  assert.equal((await stored(pilot)).coins, 3000);
});

test('the daily limit counts all withdrawals of the day, also those of other pilots', async () => {
  const admin = await adminHeaders();
  await call('PUT', '/admin/config', { instantPayoutPilot: 500, instantPayoutTotal: 700 }, admin);
  const pilots = [await oldPilot(), await oldPilot()];
  for (const pilot of pilots) {
    await linkWallet(pilot);
    await setCoins(pilot, 1000);
  }
  assert.equal((await post('/rewards/sign', { amount: 400 }, pilots[0].key)).body.review, false);
  assert.equal((await post('/rewards/sign', { amount: 400 }, pilots[1].key)).body.review, true);
  chainNonce = 1;
  assert.equal((await post('/rewards/sign', { amount: 200 }, pilots[0].key)).body.review, true);
  await call('PUT', '/admin/config', { instantPayoutPilot: 1000, instantPayoutTotal: 10_000 }, admin);
});

test('changing wallets does not pay the same withdrawal out twice', async () => {
  const pilot = await oldPilot();
  const { wallet: first } = await linkWallet(pilot);
  await setCoins(pilot, 1000);
  assert.ok((await post('/rewards/sign', { amount: 200 }, pilot.key)).body.signature);

  // The signature for the first wallet is unused, so no other wallet may get one.
  const second = ethers.Wallet.createRandom();
  assert.equal((await linkWallet(pilot, second)).response.status, 409);
  // Also not for somebody who changed the wallet before this rule existed.
  await prisma.user.update({ where: { id: pilot.id }, data: { walletAddress: second.address } });
  const refused = await post('/rewards/sign', { amount: 200 }, pilot.key);
  assert.deepEqual([refused.status, refused.body.signature], [409, undefined]);
  assert.match(refused.body.message, new RegExp(first.address.slice(0, 6)));
  assert.equal((await linkWallet(pilot, first)).response.status, 200, 'going back is possible');

  chainNonce = 1; // used, so now the wallet can change
  assert.equal((await linkWallet(pilot, second)).response.status, 200);
  const next = await post('/rewards/sign', { amount: 300 }, pilot.key);
  assert.deepEqual([next.body.reissued, next.body.amount, next.body.remainingCoins], [false, 300, 500]);
});

test('a blockchain node that lags behind costs no credits', async () => {
  const pilot = await oldPilot();
  await linkWallet(pilot);
  await setCoins(pilot, 1000);
  chainNonce = 3;
  await post('/rewards/sign', { amount: 200 }, pilot.key);
  chainNonce = 4;
  assert.equal((await get('/rewards/open', pilot.key)).body.claim, null);
  chainNonce = 3; // the next answer comes from a node that has not seen the claim yet
  assert.equal((await post('/rewards/sign', { amount: 300 }, pilot.key)).status, 400);
  assert.equal((await stored(pilot)).coins, 800);
  chainNonce = 4;
  assert.equal((await post('/rewards/sign', { amount: 300 }, pilot.key)).body.remainingCoins, 500);
});

test('the daily limit holds for pilots who withdraw at the same moment', async () => {
  const pilots = await Promise.all(Array.from({ length: 8 }, oldPilot));
  for (const pilot of pilots) {
    await linkWallet(pilot);
    await setCoins(pilot, 1000);
  }
  const { updateGameConfig } = await import('../src/lib/config');
  await updateGameConfig({ instantPayoutTotal: 3000 });
  const answers = await Promise.all(pilots.map((pilot) => post('/rewards/sign', { amount: 1000 }, pilot.key)));
  assert.equal(answers.filter(({ body }) => body.review === false).length, 3);
});

test('an approval is for one wallet and one amount of tokens', async () => {
  const pilot = await oldPilot();
  await linkWallet(pilot);
  await setCoins(pilot, 5000);
  const admin = await adminHeaders();
  await call('PUT', '/admin/config', { coinToTokenRate: 10 }, admin);
  assert.equal((await post('/rewards/sign', { amount: 2000 }, pilot.key)).body.review, true);
  assert.equal((await linkWallet(pilot)).response.status, 409);
  await call('PUT', '/admin/config', { coinToTokenRate: 1 }, admin);
  const [claim] = (await get('/admin/claims', admin)).body.claims;
  await post(`/admin/claims/${claim.id}/moderate`, { status: 'approved' }, admin);
  const signed = await post('/rewards/sign', { amount: 2000 }, pilot.key);
  assert.equal(signed.body.tokenAmount, ethers.parseEther('20000').toString());
});

test('the admin cannot undo a withdrawal by accident', async () => {
  const pilot = await oldPilot();
  await linkWallet(pilot);
  await setCoins(pilot, 1000);
  const admin = await adminHeaders();
  assert.ok((await post('/rewards/sign', { amount: 400 }, pilot.key)).body.signature);
  // The page still showed 1000 credits.
  const path = `/admin/users/${pilot.id}`;
  assert.equal((await call('PATCH', path, { coins: 1200, coinsBefore: 1000 }, admin)).status, 409);
  assert.equal((await stored(pilot)).coins, 600);
  assert.equal((await call('PATCH', path, { coins: 800, coinsBefore: 600, reviewClaims: true }, admin)).status, 200);
  assert.equal((await call('DELETE', path, undefined, admin)).status, 409);
  chainNonce = 1;
  assert.equal((await post('/rewards/sign', { amount: 100 }, pilot.key)).body.review, true);
  const [claim] = (await get('/admin/claims?status=pending', admin)).body.claims;
  await post(`/admin/claims/${claim.id}/moderate`, { status: 'approved' }, admin);
  assert.equal((await stored(pilot)).reviewClaims, true, 'one approval does not end the checks');
});

test('visitors behind Cloudflare are counted one by one', async () => {
  const { addressOf } = await import('../src/lib/rateLimit');
  const from = (header: string, ip = '172.16.0.1') => addressOf({ get: () => header, ip } as never);
  assert.equal(from('1.2.3.4'), '172.16.0.1', 'the header means nothing outside Render');
  process.env.RENDER = 'true';
  assert.deepEqual([from('1.2.3.4'), from('2001:db8:1:2:3:4:5:6'), from('2001:db8:1:2:ffff::1')], ['1.2.3.4', '2001:db8:1:2', '2001:db8:1:2']);
  delete process.env.RENDER;
});

test('a signature from before the review existed cannot pay out twice', async () => {
  const pilot = await oldPilot();
  const { wallet } = await linkWallet(pilot);
  const refunded = () => prisma.rewardClaim.create({
    data: { userId: pilot.id, walletAddress: wallet.address, amount: 300, nonce: chainNonce, signature: '0xold', contract, status: 'rejected' },
  });

  // Still usable: it becomes the open claim again, and costs its credits again.
  await refunded();
  await setCoins(pilot, 100);
  assert.match((await post('/rewards/sign', { amount: 100 }, pilot.key)).body.message, /200 more credits/);
  await setCoins(pilot, 1000);
  const again = await post('/rewards/sign', { amount: 100 }, pilot.key);
  assert.deepEqual([again.body.amount, again.body.remainingCoins], [300, 700]);

  // Used after the refund: the credits are taken before anything new is signed.
  chainNonce = 1;
  await refunded();
  chainNonce = 2;
  const next = await post('/rewards/sign', { amount: 100 }, pilot.key);
  assert.deepEqual([next.body.amount, next.body.remainingCoins], [100, 300]);
});

test('without a contract at the address no credits are taken, and the player is told', async () => {
  const pilot = await oldPilot();
  await linkWallet(pilot);
  await setCoins(pilot, 1000);
  contractThere = false;
  const answer = await post('/rewards/sign', { amount: 200 }, pilot.key);
  assert.equal(answer.status, 503);
  assert.match(answer.body.message, /not available right now/);
  assert.equal((await stored(pilot)).coins, 1000);
  assert.equal(await prisma.rewardClaim.count(), 0);
});

test('the admin sees whether withdrawals work and who signs them, but never the key', async () => {
  assert.equal((await get('/admin/withdrawals')).status, 401);
  const admin = await adminHeaders();
  const status = async () => (await get('/admin/withdrawals', admin)).body as { ok: boolean; message: string };
  const refused = await status();
  assert.equal(refused.ok, false);
  assert.match(refused.message, /does not accept the signer/);
  chainNonce = 1; // the fake node answers every question with this number, so this is a yes
  assert.deepEqual(await status(), { ok: true, message: `Withdrawals are on. The contract ${contract} accepts the signer ${signer.address}.` });
  contractThere = false;
  const lost = await status();
  assert.equal(lost.ok, false);
  assert.match(lost.message, /do not work right now/);
  assert.ok(lost.message.includes(signer.address));

  try {
    for (const [key, message] of [['', /not set/], ['not a key', /not a valid key/]] as const) {
      process.env.GAME_SERVER_PRIVATE_KEY = key;
      const off = await status();
      assert.equal(off.ok, false);
      assert.match(off.message, message);
      assert.ok(!key || !off.message.includes(key));
    }
  } finally {
    process.env.GAME_SERVER_PRIVATE_KEY = signer.privateKey;
  }
});

test('after the contract was deployed again, every unfinished withdrawal is paid once more', async () => {
  const pilot = await oldPilot();
  const { wallet } = await linkWallet(pilot);
  // Signed for a contract that is gone. Their numbers start at 0, like those of the new contract.
  for (const [nonce, amount] of [[0, 100], [1, 198], [2, 1000]]) {
    const createdAt = new Date(Date.now() - (40 - nonce) * 86_400_000);
    await prisma.rewardClaim.create({ data: { userId: pilot.id, walletAddress: wallet.address, amount, nonce, signature: '0xold', createdAt } });
  }
  const paid = [];
  for (; chainNonce < 3; chainNonce += 1) {
    const offered = (await get('/rewards/open', pilot.key)).body.claim;
    assert.ok(offered, 'the next one is offered as soon as the last one is paid');
    assert.deepEqual([offered.more, offered.tokenAmount], [2 - chainNonce, ethers.parseEther(String(offered.amount)).toString()]);
    const { status, body } = await post('/rewards/sign', { amount: 100 }, pilot.key);
    assert.equal(status, 200, body.message);
    assert.equal(body.amount, offered.amount);
    assert.deepEqual([body.nonce, body.reissued, body.contract], [chainNonce, true, contract]);
    paid.push(body.amount);
  }
  assert.deepEqual(paid.sort((a, b) => a - b), [100, 198, 1000]);
  assert.equal((await get('/rewards/open', pilot.key)).body.claim, null);

  // And the next change of contract: what was finished stays finished, what was not is signed for the new one.
  await setCoins(pilot, 500);
  const open = await post('/rewards/sign', { amount: 200 }, pilot.key);
  await prisma.rewardClaim.updateMany({ data: { contract: ethers.Wallet.createRandom().address } });
  chainNonce = 0;
  const again = await post('/rewards/sign', { amount: 200 }, pilot.key);
  assert.deepEqual([again.body.amount, again.body.nonce, again.body.contract, again.body.remainingCoins], [200, 0, contract, 300]);
  assert.notEqual(again.body.signature, open.body.signature);
});

test('an upgrade whose answer got lost is not bought a second time', async () => {
  const pilot = await newPilot();
  await setCoins(pilot, 1000);
  const ask = () => post('/ship/upgrade', { stat: 'shield', level: 1 }, pilot.key);
  assert.deepEqual([(await ask()).body.user.coins, (await ask()).body.user.coins], [850, 850]);
  const { coins, ship } = await stored(pilot);
  assert.deepEqual([coins, ship?.shieldLevel], [850, 2]);
  assert.equal((await post('/ship/upgrade', { stat: 'shield', level: 2 }, pilot.key)).body.user.coins, 550);
});

test('the admin routes answer strange input without a server error', async () => {
  const admin = await adminHeaders();
  const pilot = await newPilot();
  await setCoins(pilot, 70);
  const patch = (body: unknown) => call('PATCH', `/admin/users/${pilot.id}`, body, admin);
  assert.equal((await patch({ coins: 1e20 })).body.user.coins, 2_147_483_647);
  assert.equal((await patch({ coins: 5, coinsBefore: 1e20 })).status, 200);
  assert.equal((await patch({ coins: 6, coinsBefore: 1e9 })).status, 409);
  for (const coins of [null, '', [], true, 'x']) assert.equal((await patch({ coins })).body.user.coins, 5, 'nothing but a number changes the credits');
  for (const path of ['/admin/users?skip=1e30', `/admin/users?skip=${'9'.repeat(30)}`, '/admin/users?q=%00', '/admin/claims?status=%00', `/admin/sessions?skip=${'9'.repeat(30)}`]) {
    assert.equal((await get(path, admin)).status, 200, path);
  }
  for (const id of ['nope', '%00', crypto.randomUUID()]) {
    const calls = [call('PATCH', `/admin/users/${id}`, { coins: 1 }, admin), post(`/admin/users/${id}/ban`, {}, admin), call('DELETE', `/admin/users/${id}`, undefined, admin),
      call('DELETE', `/admin/sessions/${id}`, undefined, admin), post(`/admin/claims/${id}/moderate`, { status: 'approved' }, admin)];
    assert.deepEqual((await Promise.all(calls)).map((res) => res.status), [404, 404, 404, 404, 404], id);
  }
});

test('the overview counts pilots and runs by day', async () => {
  const [one, two] = [await newPilot(), await newPilot()];
  const add = (pilot: Pilot, daysAgo: number) => prisma.gameSession.create({ data: { userId: pilot.id, createdAt: new Date(Date.now() - daysAgo * 86_400_000) } });
  for (const [pilot, daysAgo] of [[one, 0], [one, 0], [one, 3], [two, 3], [two, 30]] as const) await add(pilot, daysAgo);
  const { body } = await get('/admin/analytics', await adminHeaders());
  assert.deepEqual([body.totalSessions, body.runsToday, body.activeUsersToday, body.activeUsers7d], [5, 2, 1, 2]);
  assert.deepEqual(body.runsByDay.map((day: { count: number }) => day.count), [0, 0, 0, 2, 0, 0, 2]);
  assert.deepEqual([body.runsByDay[6].date, body.signupsByDay[6].count], [new Date().toISOString().slice(0, 10), 2]);
});

test('admin routes need a valid token, and settings are kept inside safe limits', async () => {
  for (const path of ['/admin/users', '/admin/analytics', '/admin/config']) assert.equal((await get(path)).status, 401);
  assert.equal((await get('/admin/users', { authorization: 'Bearer a.b' })).status, 401);
  assert.equal((await post('/admin/login', { password: 'wrong' })).status, 401);

  const admin = await adminHeaders();
  const saved = await call('PUT', '/admin/config', { minClaimAmount: 150.7, difficultySpawnScale: 0, coinToTokenRate: 1.5, fuelUpgradeBaseCost: 'x' }, admin);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.config.minClaimAmount, 151);
  assert.equal(saved.body.config.difficultySpawnScale, 0.1);
  assert.equal(saved.body.config.coinToTokenRate, 2);
  assert.equal(saved.body.config.fuelUpgradeBaseCost, 125);

  const pilot = await newPilot();
  await flyWithTicket(pilot, 1);
  assert.equal((await get('/admin/analytics', admin)).body.totalSessions, 1);
  assert.equal((await get('/admin/users?q=guest', admin)).body.total, 1);
  assert.equal((await get('/admin/sessions?take=-5', admin)).body.sessions[0].suspicious, false);
  assert.equal((await call('DELETE', `/admin/users/${pilot.id}`, undefined, admin)).body.success, true);
  assert.equal(await prisma.user.count(), 0);
});

test('password guessing is slowed down', async () => {
  let last = 0;
  for (let i = 0; i < 11; i += 1) last = (await post('/admin/login', { password: `guess${i}` })).status;
  assert.equal(last, 429);
});

test('the entry for Vercel is the whole server, and the limits hold for both together', async () => {
  const { default: second } = await import('../api/index');
  await new Promise<void>((done) => second.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${(second.address() as AddressInfo).port}`;
  const socket = connectLive(address, { transports: ['websocket'] });
  try {
    await new Promise<void>((done, failed) => socket.once('connect', done).once('connect_error', failed));
    const heard = new Promise<{ username: string }>((done) => socket.once('runFinished', done));
    const pilot = await newPilot();
    const { tickets } = (await post('/tickets', { count: 1 }, pilot.key)).body;
    const send = (path: string, body: unknown, headers: Headers = {}) => fetch(`${address}/api${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ip}`, ...headers }, body: JSON.stringify(body),
    });
    assert.equal((await send('/user/sync', fly(tickets[0].seed, tickets[0].id).body, pilot.key)).status, 200);
    assert.equal((await heard).username, (await stored(pilot)).username);

    const guesses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const password = { password: `guess${i}` };
      guesses.push(i % 2 ? (await send('/admin/login', password)).status : (await post('/admin/login', password)).status);
    }
    assert.deepEqual(guesses, [...Array(10).fill(401), 429]);
  } finally {
    socket.disconnect();
    second.closeAllConnections();
    second.close();
  }
});

test('attempts are counted in the database, each one and only for their time', async () => {
  const { countInDatabase } = await import('../src/lib/rateLimit');
  const count = countInDatabase('test', 300);
  const all = await Promise.all(Array.from({ length: 20 }, () => count('10.1.2.3')));
  assert.deepEqual(all.map((hits) => hits.count).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(all.every(({ resetAt }) => Math.abs(resetAt - Date.now()) < 5000), 'the time does not depend on a time zone');
  assert.ok(!JSON.stringify(await prisma.hitCount.findMany()).includes('10.1.2.3'), 'no address is stored');

  await count('10.9.9.9');
  await countInDatabase('other', 60_000)('10.1.2.3');
  await new Promise((done) => setTimeout(done, 350));
  assert.equal((await count('10.1.2.3')).count, 1, 'the same address may try again');
  assert.equal(await prisma.hitCount.count(), 2, 'what is over is deleted');
});

test('bad input gets a clean error', async () => {
  const broken = await post('/auth', '{"isGuest":');
  assert.equal(broken.status, 400);
  assert.ok(!JSON.stringify(broken.body).includes('at '));
  assert.equal((await get('/nope')).status, 404);
});

/** The pilot's wallet sends SCR to the address that nobody can open, or whatever `more` says. */
function pay(from: string, price: number, more: Partial<Payment> = {}) {
  const payment = { hash: ethers.hexlify(crypto.randomBytes(32)), token: contract, from, to: BURN_ADDRESS, value: ethers.parseEther(String(price)), status: '0x1', mined: true, listed: false, ...more };
  payments.push(payment);
  return payment.hash;
}
async function painter() {
  const pilot = await newPilot();
  const { wallet } = await linkWallet(pilot);
  return { ...pilot, wallet: wallet.address };
}

test('a payment in SCR gives the paint once, and everybody sees it', async () => {
  const pilot = await painter();
  const hash = pay(pilot.wallet, 250, { mined: false });
  assert.deepEqual((await post('/paints/pay', { hash }, pilot.key)).body, { success: true, waiting: true });
  payments[0].mined = true;
  const answers = await Promise.all([1, 2, 3].map(() => post('/paints/pay', { hash: hash.toUpperCase().replace('0X', '0x') }, pilot.key)));
  for (const { status, body } of answers) {
    assert.equal(status, 200);
    assert.deepEqual([body.paint, body.user.paint, body.user.paints], ['aurora', 'aurora', ['aurora']]);
  }
  assert.equal(await prisma.paintPayment.count(), 1);

  await flyWithTicket(pilot, 5);
  for (const period of ['season', 'weekly', 'allTime']) {
    assert.equal((await get(`/leaderboard?period=${period}`)).body.leaderboard[0].paint, 'aurora', period);
  }
  assert.equal((await post('/paints/wear', { paint: '' }, pilot.key)).body.user.paint, '');
  // Sending the old payment again does not change what the pilot has chosen since.
  assert.equal((await post('/paints/pay', { hash }, pilot.key)).body.user.paint, '');
  assert.equal((await post('/paints/wear', { paint: 'aurora' }, pilot.key)).body.user.paint, 'aurora');
  for (const paint of ['ember', 'nonsense', null, ['aurora']]) assert.equal((await post('/paints/wear', { paint }, pilot.key)).status, 400);
});

test('a wrong payment gives no paint', async () => {
  const pilot = await painter();
  const other = await painter();
  const wrong: [string, string, number][] = [
    ['another token', pay(pilot.wallet, 100, { token: ethers.Wallet.createRandom().address }), 400],
    ['another receiver', pay(pilot.wallet, 100, { to: other.wallet }), 400],
    ['too little', pay(pilot.wallet, 99), 400],
    ['a little too much', pay(pilot.wallet, 0, { value: ethers.parseEther('100') + 1n }), 400],
    ['failed on the chain', pay(pilot.wallet, 100, { status: '0x0' }), 400],
    ['another wallet', pay(ethers.Wallet.createRandom().address, 100), 409],
    ['the wallet of another pilot', pay(other.wallet, 100), 409],
    ['no transaction', 'abc', 400],
  ];
  for (const [what, hash, status] of wrong) assert.equal((await post('/paints/pay', { hash }, pilot.key)).status, status, what);
  assert.equal((await post('/paints/pay', { hash: pay(pilot.wallet, 100) }, (await newPilot()).key)).status, 409, 'a pilot without a wallet');
  assert.deepEqual((await stored(pilot)).paints, []);
  assert.equal(await prisma.paintPayment.count(), 0);

  // The chain cannot be asked: the page keeps the payment and sends it again.
  const hash = pay(pilot.wallet, 100);
  chainUp = false;
  const unreachable = await post('/paints/pay', { hash }, pilot.key);
  assert.equal(unreachable.status, 503);
  assert.match(unreachable.body.message, /not lost/);
  chainUp = true;
  assert.equal((await post('/paints/pay', { hash }, pilot.key)).status, 200);

  // The wallet moves on to another pilot. What it has paid before stays used.
  await prisma.user.update({ where: { id: pilot.id }, data: { walletAddress: null } });
  await prisma.user.update({ where: { id: other.id }, data: { walletAddress: pilot.wallet } });
  assert.equal((await post('/paints/pay', { hash }, other.key)).status, 409);
  assert.deepEqual((await stored(other)).paints, []);
});

test('a payment that nobody told the server about is found', async () => {
  const pilot = await painter();
  pay(pilot.wallet, 100, { listed: true });
  pay(pilot.wallet, 500, { listed: true });
  pay(pilot.wallet, 77, { listed: true });
  // The explorer alone is not enough: this one is not on the chain.
  pay(pilot.wallet, 250, { listed: true, mined: false });
  const { body } = await post('/paints/find', {}, pilot.key);
  assert.deepEqual(body.user.paints.sort(), ['ember', 'steel']);
  assert.deepEqual((await post('/paints/find', {}, pilot.key)).body.user.paints.length, 2);
  assert.equal(await prisma.paintPayment.count(), 2);

  // Without an answer from the explorer, the hangar still opens.
  const { EXPLORER_URL } = process.env;
  process.env.EXPLORER_URL = 'http://127.0.0.1:9';
  assert.equal((await post('/paints/find', {}, pilot.key)).status, 200);
  process.env.EXPLORER_URL = EXPLORER_URL;
});

test('the copies of the shared code agree', async () => {
  const paints = await import('../src/lib/paints');
  assert.deepEqual(paints.PAINTS.map(({ id, price }) => [id, price]), PAINTS.map(({ id, price }) => [id, price]));
  assert.equal(paints.BURN_ADDRESS, BURN_ADDRESS);
  assert.equal(new Set(PAINTS.map(({ price }) => price)).size, PAINTS.length, 'two paints with one price');

  const { TOKEN_CONTRACT } = await import('../src/lib/chain');
  const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(read('../src/lib/sim.ts'), read('../../../packages/shared/src/sim.ts'), 'copy packages/shared/src/sim.ts to apps/backend/src/lib/sim.ts');
  assert.equal(read('../src/lib/missions.ts'), read('../../../packages/shared/src/missions.ts'), 'copy packages/shared/src/missions.ts to apps/backend/src/lib/missions.ts');
  for (const run of [{ distance: 0, coins: 0, cargoCollected: 0, timeSurvived: 0 }, { distance: 4321, coins: 960, cargoCollected: 61, timeSurvived: 99 }]) {
    assert.equal(runs.scoreOf(run), shared.computeScore(run));
    assert.equal(runs.xpOf(runs.scoreOf(run)), shared.computeXp(shared.computeScore(run)));
  }
  const now = Date.now();
  assert.equal(link.walletLinkMessage(contract, 'abc', now), shared.walletLinkMessage(contract, 'abc', now));
  assert.equal(TOKEN_CONTRACT, contract, 'the game and the server have to use the same token contract');
  assert.equal(contract, ethers.getAddress(contract), 'it is compared with stored addresses, so it needs their capital letters');
});
