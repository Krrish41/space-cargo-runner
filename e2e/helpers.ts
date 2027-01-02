import { expect, test as base } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import type { APIRequestContext, Page } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import type { useStore } from '../apps/frontend/src/store/useStore';
import type { EntityKind, Simulation } from '../packages/shared/src';
import { E2E_ADMIN_PASSWORD, E2E_BACKEND_URL, E2E_DATABASE_URL } from '../scripts/test-env.mjs';
import { autopilot } from './autopilot';

declare global {
  interface Window {
    __scr: { game: Phaser.Game; store: typeof useStore };
  }
}

export const API = E2E_BACKEND_URL;

let visitors = 0;
/** Every test is a visitor with an address of its own, because the server limits the requests per address. */
export const test = base.extend({
  extraHTTPHeaders: ({}, use, { workerIndex }) => use({ 'x-forwarded-for': `10.0.${workerIndex}.${++visitors}` }),
});

/** Opens the game and waits until the scene is running. Fails the test on any page error. */
export async function openGame(page: Page) {
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.goto('./');
  await waitForScene(page);
}

export async function waitForScene(page: Page) {
  await page.waitForFunction(() => window.__scr?.game.scene.isActive('MainScene'), undefined, { timeout: 30_000 });
}

export async function goOnline(page: Page) {
  await page.waitForFunction(() => window.__scr?.store.getState().connection === 'online', undefined, { timeout: 20_000 });
}

export async function startRun(page: Page) {
  await waitForScene(page);
  await page.getByRole('button', { name: 'Start engine' }).click();
  await page.waitForFunction(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).isPlaying);
}

/** Starts a run in which nothing appears, so a test decides what happens. The server would refuse such a run. */
export async function startQuietRun(page: Page) {
  await startRun(page);
  await page.evaluate(() => {
    const { sim } = window.__scr.game.scene.getScene('MainScene') as MainScene;
    Object.assign(sim!, { spawn: () => undefined, entities: [] });
  });
}

/** Puts something on the field, measured from the ship. */
export async function put(page: Page, kind: EntityKind, dx = 0, dy = 0) {
  await page.evaluate(([what, right, down]) => {
    const sim = (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!;
    const x = sim.shipX + right;
    const y = sim.shipY + down;
    sim.entities.push({ kind: what, x, y, lastX: x, lastY: y, size: 82, reach: 30, round: false, speed: 0, drift: 0, spin: 0, bornAt: 0, armed: false });
  }, [kind, dx, dy] as const);
}

/** Waits until the game itself has played for this long, however slowly it renders. */
export async function playFor(page: Page, ms: number) {
  const end = (await elapsed(page)) + ms;
  await page.waitForFunction((until) => (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!.elapsedMs >= until, end);
}

export const elapsed = (page: Page): Promise<number> =>
  page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!.elapsedMs);

const gameOver = (page: Page) => expect(page.getByRole('heading', { name: /critical failure|new record|first place/i })).toBeVisible();

/** Ends a quiet run. */
export async function crash(page: Page) {
  await page.evaluate(() => {
    (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!.failure = 'REASON: HULL COMPROMISED';
  });
  await gameOver(page);
}

/**
 * Plays a whole honest run in a moment: the autopilot collects some cargo and then steers
 * into whatever is dangerous. Every tick goes through the scene, so the server accepts it.
 */
export async function flyRun(page: Page, cargo = 2) {
  await startRun(page);
  await page.evaluate(([source, enough]) => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    const pilot = new Function(`return (${source})`)() as typeof autopilot;
    const sim = scene.sim as Simulation;
    const wreck = () => {
      const [next] = sim.entities
        .filter(({ kind, y }) => /Asteroid|Mine|Debris/i.test(kind) && y < sim.shipY)
        .sort((a, b) => b.y - a.y);
      return next && Math.abs(next.x - sim.shipX) > 10 ? (Math.sign(next.x - sim.shipX) as -1 | 1) : 0;
    };
    while (!sim.over) scene.advance(sim.cargo < enough ? pilot(sim) : wreck());
  }, [autopilot.toString(), cargo] as const);
  await gameOver(page);
  const run = await state(page, (s) => s.lastRun);
  expect(run!.cargoCollected).toBeGreaterThanOrEqual(1);
  return run!;
}

export const state = <T>(page: Page, read: (s: ReturnType<typeof useStore.getState>) => T): Promise<T> =>
  page.evaluate(`(${read.toString()})(window.__scr.store.getState())`) as Promise<T>;

interface StoredPilot {
  paint: string;
  paints: string[];
  id: string;
  username: string;
  coins: number;
  xp: number;
  highScore: number;
  walletAddress: string | null;
}

/** What the server has stored for the pilot in this browser. */
export async function serverPilot(page: Page): Promise<StoredPilot> {
  const key = await page.evaluate(() => localStorage.getItem('scr:key'));
  const response = await page.request.post(`${API}/api/auth`, { data: {}, headers: { Authorization: `Bearer ${key}` } });
  return (await response.json()).user;
}

export async function adminHeaders(request: APIRequestContext) {
  const { token } = await (await request.post(`${API}/api/admin/login`, { data: { password: E2E_ADMIN_PASSWORD } })).json();
  return { Authorization: `Bearer ${token}` };
}

/** Makes the pilot two days old. The withdrawals of new pilots wait for the admin. */
export async function agePilot(page: Page) {
  const prisma = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  await prisma.user.update({ where: { id: (await serverPilot(page)).id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
  await prisma.$disconnect();
}

/** Gives the pilot credits and loads the page again, so that it shows them. */
export async function giveCredits(page: Page, coins: number) {
  const { id } = await serverPilot(page);
  await page.request.patch(`${API}/api/admin/users/${id}`, { data: { coins }, headers: await adminHeaders(page.request) });
  await page.reload();
  await goOnline(page);
}

/** Withdrawals of a linked pilot from the summer of 2026 that were never finished. Their credits are long gone from the balance. */
export async function addOldWithdrawals(page: Page, amounts: number[]) {
  const prisma = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  const { id, walletAddress } = await serverPilot(page);
  for (const [i, amount] of amounts.entries()) {
    const createdAt = new Date(Date.UTC(2026, 7, 12 - i, 12));
    await prisma.rewardClaim.create({ data: { userId: id, walletAddress: walletAddress!, amount, nonce: i, signature: '0xold', createdAt } });
  }
  await prisma.$disconnect();
}

/** As if the pilot had finished every withdrawal in another window. */
export async function finishWithdrawalsElsewhere(page: Page) {
  const prisma = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  await prisma.rewardClaim.updateMany({ where: { userId: (await serverPilot(page)).id }, data: { claimed: true } });
  await prisma.$disconnect();
}

/** Makes the server unreachable for this page until the returned function is called. */
export async function sleepServer(page: Page) {
  const pattern = `${API}/**`;
  await page.route(pattern, (route) => route.abort());
  return () => page.unroute(pattern);
}