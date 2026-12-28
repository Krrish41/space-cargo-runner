/**
 * API tests against a real Postgres database.
 *
 * Every table is emptied first, so this uses its own throwaway database (`npm run test:db`)
 * and never the one from .env. It refuses to run unless the database name ends in "_test".
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { ethers } from 'ethers';
import * as shared from '../../../packages/shared/src/scoring';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres:test@127.0.0.1:55439/scr_test';
const databaseName = new URL(process.env.DATABASE_URL).pathname.slice(1);
if (!databaseName.endsWith('_test')) {
  throw new Error(`Refusing to run: these tests empty the database, and "${databaseName}" does not end in "_test".`);
}

// A stand-in for the blockchain node that answers nonces(address).
let chainNonce = 0;
let chainUp = true;
const rpc = http.createServer((req, res) => {
  let body = '';
  req.on('data', (part) => (body += part));
  req.on('end', () => {
    if (!chainUp) {
      res.writeHead(500).end();
      return;
    }
    const answer = (call: { id: number; method: string }) => ({
      jsonrpc: '2.0',
      id: call.id,
      result: call.method === 'eth_chainId' ? '0x22' : ethers.zeroPadValue(ethers.toBeHex(chainNonce), 32),
    });
    const parsed = JSON.parse(body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(answer) : answer(parsed)));
  });
});

const signer = ethers.Wallet.createRandom();
const contract = ethers.Wallet.createRandom().address;

let base = '';
let close: () => Promise<void>;
let prisma: typeof import('../src/lib/prisma').prisma;
let runs: typeof import('../src/lib/runs');
let link: typeof import('../src/lib/walletLink');
let ip = 1;

before(async () => {
  await new Promise<void>((done) => rpc.listen(0, '127.0.0.1', done));
  Object.assign(process.env, {
    RPC_URL: `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`,
    TOKEN_CONTRACT_ADDRESS: contract,
    GAME_SERVER_PRIVATE_KEY: signer.privateKey,
    CHAIN_ID: '34',
    ADMIN_PASSWORD: 'test-password',
    ADMIN_TOKEN_SECRET: 'test-secret',
  });
  ({ prisma } = await import('../src/lib/prisma'));
  runs = await import('../src/lib/runs');
  link = await import('../src/lib/walletLink');
  const { server, io } = (await import('../src/app')).createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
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
  await prisma.$executeRawUnsafe('TRUNCATE "RewardClaim", "GameSession", "Ship", "User", "GameConfig" CASCADE');
  const { updateGameConfig } = await import('../src/lib/config');
  await updateGameConfig({ maintenanceMode: false });
  chainNonce = 0;
  chainUp = true;
  ip += 1; // each test gets its own rate-limit bucket
});

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ip}`, ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const post = (path: string, body: unknown, headers?: Record<string, string>) => call('POST', path, body, headers);
const get = (path: string, headers?: Record<string, string>) => call('GET', path, undefined, headers);
const newPilot = async () => (await post('/auth', { isGuest: true })).body.user;
const RUN = { distance: 600, coins: 40, cargoCollected: 4, timeSurvived: 18 };
const adminHeaders = async () => ({ authorization: `Bearer ${(await post('/admin/login', { password: 'test-password' })).body.token}` });

async function linkWallet(userId: string, publicId: string, wallet = ethers.Wallet.createRandom() as ethers.HDNodeWallet) {
  const issuedAt = Date.now();
  const signature = await wallet.signMessage(link.walletLinkMessage(wallet.address, publicId, issuedAt));
  return { wallet, response: await post('/wallet/bind', { userId, walletAddress: wallet.address, issuedAt, signature }) };
}

test('auth creates a guest once and returns the same pilot afterwards', async () => {
  const pilot = await newPilot();
  assert.match(pilot.username, /^guest_/);
  assert.equal(pilot.ship.shieldLevel, 1);
  const again = await post('/auth', { isGuest: true, userId: pilot.id });
  assert.equal(again.body.user.id, pilot.id);
  assert.equal(await prisma.user.count(), 1);
});

test('auth does not hand over an account for a public username or a telegram id', async () => {
  const victim = await newPilot();
  for (const body of [{ isGuest: true, username: victim.username }, { telegramId: '1', username: 'x' }, { userId: { not: '' } }]) {
    const res = await post('/auth', body);
    assert.notEqual(res.body.user?.id, victim.id);
  }
});

test('a run is saved once, with score and XP worked out by the server', async () => {
  const pilot = await newPilot();
  const runId = crypto.randomUUID();
  const first = await post('/user/sync', { userId: pilot.id, runId, ...RUN, xp: 25000, score: 999999 });
  assert.equal(first.status, 200);
  assert.equal(first.body.score, 600 + 400 + 100 + 18);
  assert.equal(first.body.user.coins, 40);
  assert.equal(first.body.user.xp, 111);
  assert.equal(first.body.user.highScore, 1118);

  const retry = await post('/user/sync', { userId: pilot.id, runId, ...RUN });
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.user.coins, 40);
  assert.equal(await prisma.gameSession.count(), 1);
});

test('the same run sent twice at the same moment is credited once', async () => {
  const pilot = await newPilot();
  const runId = crypto.randomUUID();
  const all = await Promise.all(Array.from({ length: 6 }, () => post('/user/sync', { userId: pilot.id, runId, ...RUN })));
  assert.ok(all.every((res) => res.status === 200));
  const user = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id } });
  assert.equal(user.coins, 40);
});

test('a lower score does not replace the high score', async () => {
  const pilot = await newPilot();
  await post('/user/sync', { userId: pilot.id, ...RUN });
  const res = await post('/user/sync', { userId: pilot.id, ...RUN, distance: 100, timeSurvived: 3 });
  assert.equal(res.body.user.highScore, 1118);
});

test('impossible runs are refused', async () => {
  const pilot = await newPilot();
  const bad = [
    { ...RUN, distance: -1 },
    { ...RUN, distance: '600' },
    { ...RUN, distance: null },
    { ...RUN, distance: 9_999_999 },
    { ...RUN, coins: 5000 },
    { ...RUN, coins: 40, cargoCollected: 0 },
    { ...RUN, cargoCollected: 5000, coins: 5000 },
    { ...RUN, distance: 200_000 },
  ];
  for (const run of bad) {
    const res = await post('/user/sync', { userId: pilot.id, ...run });
    assert.equal(res.status, 400, JSON.stringify(run));
  }
  const user = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id } });
  assert.equal(user.coins, 0);
});

test('a new account cannot bank hours of flight in one go', async () => {
  const pilot = await newPilot();
  let refused = 0;
  for (let i = 0; i < 4; i += 1) {
    const res = await post('/user/sync', { userId: pilot.id, distance: 30_000, coins: 0, cargoCollected: 0, timeSurvived: 400 });
    if (res.status === 400) refused += 1;
  }
  assert.ok(refused >= 1);
});

test('mission bonuses are paid once', async () => {
  const pilot = await newPilot();
  const run = { distance: 800, coins: 120, cargoCollected: 12, timeSurvived: 24 };
  const first = await post('/user/sync', { userId: pilot.id, ...run });
  assert.deepEqual(first.body.missions, ['mission-distance', 'mission-cargo']);
  assert.equal(first.body.user.coins, 240);
  const second = await post('/user/sync', { userId: pilot.id, ...run });
  assert.deepEqual(second.body.missions, []);
  assert.equal(second.body.user.coins, 360);
});

test('banned pilots cannot save runs and leave the leaderboard and feed', async () => {
  const pilot = await newPilot();
  await post('/user/sync', { userId: pilot.id, ...RUN });
  const admin = await adminHeaders();
  assert.equal((await post(`/admin/users/${pilot.id}/ban`, { banned: true }, admin)).body.banned, true);
  assert.equal((await post('/user/sync', { userId: pilot.id, ...RUN })).status, 403);
  assert.equal((await get('/leaderboard')).body.leaderboard.length, 0);
  assert.equal((await get('/leaderboard?period=weekly')).body.leaderboard.length, 0);
  assert.equal((await get('/feed')).body.feed.length, 0);
});

test('public data never contains the secret pilot id', async () => {
  const pilot = await newPilot();
  await post('/user/sync', { userId: pilot.id, ...RUN });
  const pages = await Promise.all([get('/leaderboard'), get('/leaderboard?period=weekly'), get('/feed')]);
  for (const page of pages) assert.ok(!JSON.stringify(page.body).includes(pilot.id));
  assert.equal(pages[0].body.leaderboard[0].id, pilot.publicId);
  assert.equal(pages[1].body.leaderboard[0].highScore, 1118);
  assert.equal(pages[2].body.feed[0].highScore, 1118);
});

test('maintenance mode refuses runs so the client keeps them for later', async () => {
  const pilot = await newPilot();
  await call('PUT', '/admin/config', { maintenanceMode: true }, await adminHeaders());
  assert.equal((await post('/user/sync', { userId: pilot.id, ...RUN })).status, 503);
  assert.equal((await get('/config')).body.config.maintenanceMode, true);
});

test('rename checks the name', async () => {
  const [a, b] = [await newPilot(), await newPilot()];
  assert.equal((await post('/user/rename', { userId: a.id, newName: '  Ace   One ' })).body.user.username, 'Ace One');
  assert.equal((await post('/user/rename', { userId: b.id, newName: 'ACE ONE' })).body.message, 'Name already taken');
  for (const newName of ['ab', '     ', '<b>hi</b>', 'x'.repeat(21), 42]) {
    assert.equal((await post('/user/rename', { userId: b.id, newName })).status, 400);
  }
  assert.equal((await post('/user/rename', { userId: crypto.randomUUID(), newName: 'Nobody' })).status, 404);
});

test('upgrades cost credits and cannot be bought twice with the same credits', async () => {
  const pilot = await newPilot();
  assert.equal((await post('/ship/upgrade', { userId: pilot.id, stat: 'shield' })).body.message, 'Not enough credits');
  await prisma.user.update({ where: { id: pilot.id }, data: { coins: 160 } });
  const clicks = await Promise.all([1, 2, 3].map(() => post('/ship/upgrade', { userId: pilot.id, stat: 'shield' })));
  assert.equal(clicks.filter((res) => res.status === 200).length, 1);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
  assert.equal(user.coins, 10);
  assert.equal(user.ship?.shieldLevel, 2);
});

test('a wallet can only be linked by its owner', async () => {
  const pilot = await newPilot();
  const thief = await newPilot();
  const { wallet, response } = await linkWallet(pilot.id, pilot.publicId);
  assert.equal(response.body.user.walletAddress, wallet.address);

  const issuedAt = Date.now();
  const body = { userId: thief.id, walletAddress: wallet.address, issuedAt };
  assert.equal((await post('/wallet/bind', body)).status, 401);
  const forged = await ethers.Wallet.createRandom().signMessage(link.walletLinkMessage(wallet.address, thief.publicId, issuedAt));
  assert.equal((await post('/wallet/bind', { ...body, signature: forged })).status, 401);
  const old = Date.now() - 3_600_000;
  const expired = await wallet.signMessage(link.walletLinkMessage(wallet.address, thief.publicId, old));
  assert.equal((await post('/wallet/bind', { ...body, issuedAt: old, signature: expired })).status, 401);

  // The owner on a new device gets the existing pilot back.
  const { response: back } = await linkWallet(thief.id, thief.publicId, wallet);
  assert.equal(back.body.user.id, pilot.id);
});

test('a withdrawal is signed for the contract and an unused one is returned again', async () => {
  const pilot = await newPilot();
  const { wallet } = await linkWallet(pilot.id, pilot.publicId);
  await prisma.user.update({ where: { id: pilot.id }, data: { coins: 500 } });

  const first = await post('/rewards/sign', { userId: pilot.id, amount: 200 });
  assert.equal(first.status, 200);
  assert.equal(first.body.remainingCoins, 300);
  const recovered = ethers.verifyTypedData(
    { name: 'SpaceCargoToken', version: '1', chainId: 34, verifyingContract: contract },
    { Reward: [{ name: 'player', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'nonce', type: 'uint256' }] },
    { player: wallet.address, amount: BigInt(first.body.tokenAmount), nonce: 0 },
    first.body.signature
  );
  assert.equal(recovered, signer.address);

  const again = await post('/rewards/sign', { userId: pilot.id, amount: 300 });
  assert.equal(again.body.reissued, true);
  assert.equal(again.body.amount, 200);
  assert.equal(again.body.remainingCoins, 300);

  chainNonce = 1; // the player used the first signature
  const next = await post('/rewards/sign', { userId: pilot.id, amount: 300 });
  assert.equal(next.body.reissued, false);
  assert.equal(next.body.remainingCoins, 0);
  assert.equal(await prisma.rewardClaim.count({ where: { claimed: true } }), 1);
});

test('withdrawals at the same moment take credits once, and failures take none', async () => {
  const pilot = await newPilot();
  await linkWallet(pilot.id, pilot.publicId);
  await prisma.user.update({ where: { id: pilot.id }, data: { coins: 1000 } });

  chainUp = false;
  assert.equal((await post('/rewards/sign', { userId: pilot.id, amount: 200 })).status, 500);
  chainUp = true;
  assert.equal((await post('/rewards/sign', { userId: pilot.id, amount: 50 })).status, 400);
  assert.equal((await post('/rewards/sign', { userId: pilot.id, amount: 150.5 })).status, 400);
  assert.equal((await post('/rewards/sign', { userId: pilot.id, amount: 5000 })).status, 400);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: pilot.id } })).coins, 1000);

  await Promise.all([1, 2, 3, 4].map(() => post('/rewards/sign', { userId: pilot.id, amount: 200 })));
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: pilot.id } })).coins, 800);
  assert.equal(await prisma.rewardClaim.count(), 1);
});

test('admin rejects a claim: refund if unused, no refund if already on-chain', async () => {
  const pilot = await newPilot();
  await linkWallet(pilot.id, pilot.publicId);
  await prisma.user.update({ where: { id: pilot.id }, data: { coins: 400 } });
  const admin = await adminHeaders();
  const coins = async () => (await prisma.user.findUniqueOrThrow({ where: { id: pilot.id } })).coins;

  await post('/rewards/sign', { userId: pilot.id, amount: 200 });
  const [claim] = (await get('/admin/claims', admin)).body.claims;
  chainUp = false;
  assert.equal((await post(`/admin/claims/${claim.id}/moderate`, { status: 'rejected' }, admin)).status, 502);
  assert.equal(await coins(), 200);
  chainUp = true;
  assert.equal((await post(`/admin/claims/${claim.id}/moderate`, { status: 'rejected' }, admin)).status, 200);
  assert.equal(await coins(), 400);

  await post('/rewards/sign', { userId: pilot.id, amount: 200 });
  const second = await prisma.rewardClaim.findFirstOrThrow({ where: { status: 'approved' } });
  chainNonce = 1;
  assert.equal((await post(`/admin/claims/${second.id}/moderate`, { status: 'rejected' }, admin)).status, 409);
  assert.equal(await coins(), 200);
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
  await post('/user/sync', { userId: pilot.id, ...RUN });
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

test('bad input gets a clean error', async () => {
  const broken = await post('/auth', '{"isGuest":');
  assert.equal(broken.status, 400);
  assert.ok(!JSON.stringify(broken.body).includes('at '));
  assert.equal((await get('/nope')).status, 404);
});

test('the copies of the shared formulas agree', () => {
  for (const run of [RUN, { distance: 0, coins: 0, cargoCollected: 0, timeSurvived: 0 }, { distance: 4321, coins: 960, cargoCollected: 61, timeSurvived: 99 }]) {
    assert.equal(runs.scoreOf(run), shared.computeScore(run));
    assert.equal(runs.xpOf(runs.scoreOf(run)), shared.computeXp(shared.computeScore(run)));
  }
  for (const bonus of runs.MISSION_BONUSES) {
    const rule = shared.MISSIONS.find((mission) => mission.id === bonus.id);
    assert.deepEqual([rule?.target, rule?.bonusCoins, rule?.bonusXp], [bonus.target, bonus.coins, bonus.xp]);
  }
  const now = Date.now();
  assert.equal(link.walletLinkMessage(contract, 'abc', now), shared.walletLinkMessage(contract, 'abc', now));
});
