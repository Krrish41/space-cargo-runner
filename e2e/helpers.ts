import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import type { useStore } from '../apps/frontend/src/store/useStore';
import { E2E_BACKEND_URL } from '../scripts/test-env.mjs';

declare global {
  interface Window {
    __scr: { game: Phaser.Game; store: typeof useStore };
  }
}

export const API = E2E_BACKEND_URL;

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

/** Starts a run in which nothing spawns, so a test decides what happens. */
export async function startQuietRun(page: Page) {
  await page.getByRole('button', { name: 'Start engine' }).click();
  await page.waitForFunction(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).isPlaying);
  await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    scene.spawnEntity = () => undefined;
    for (const group of [scene.obstacles, scene.cargoGroup, scene.fuelTanks, scene.powerUps]) group.clear(true, true);
  });
}

/** Waits until the game itself has played for this long, however slowly it renders. */
export async function playFor(page: Page, ms: number) {
  await page.evaluate(
    (duration) =>
      new Promise<void>((resolve) => {
        const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
        const end = scene.elapsedMs + duration;
        const timer = setInterval(() => {
          if (scene.elapsedMs < end) return;
          clearInterval(timer);
          resolve();
        }, 10);
      }),
    ms,
  );
}

/** Collects cargo and then ends the run through the same calls the scene makes. */
export async function finishRun(page: Page, { coins = 0, cargo = 0 } = {}) {
  await page.evaluate(([c, n]) => {
    const { store } = window.__scr;
    if (n) store.getState().collect(c, n);
    store.getState().damageShip(100_000, 'REASON: HULL COMPROMISED');
  }, [coins, cargo]);
  await expect(page.getByRole('heading', { name: 'Critical failure' })).toBeVisible();
}

export const state = <T>(page: Page, read: (s: ReturnType<typeof useStore.getState>) => T): Promise<T> =>
  page.evaluate(`(${read.toString()})(window.__scr.store.getState())`) as Promise<T>;

/** What the server has stored for the pilot in this browser. */
export async function serverPilot(page: Page): Promise<{ id: string; username: string; coins: number; xp: number; highScore: number }> {
  const userId = await page.evaluate(() => localStorage.getItem('userId'));
  const response = await page.request.post(`${API}/api/auth`, { data: { isGuest: true, userId } });
  return (await response.json()).user;
}

/** Makes the server unreachable for this page until the returned function is called. */
export async function sleepServer(page: Page) {
  const pattern = `${API}/**`;
  await page.route(pattern, (route) => route.abort());
  return () => page.unroute(pattern);
}
