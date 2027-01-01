/** The start page: the ship in its hangar, the launch, and what there is to see while the server sleeps. */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { API, goOnline, openGame, sleepServer, startQuietRun, startRun, state, test, waitForScene } from './helpers';

const BOARD = [{ id: 'a', username: 'Ada', highScore: 22_117 }, { id: 'b', username: 'Nova', highScore: 16_071 }];
const board = (page: Page) => page.getByRole('region', { name: 'Live feed' });

/** As if this browser had been here before, at that moment. */
const saveBoard = (page: Page, period: string, at: string) =>
  page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`scr:board:${period}`, JSON.stringify({ at, leaderboard: BOARD })]);

test('while the server sleeps, the records of the last visit are there, with their date', async ({ page }) => {
  // A server that wakes up takes the request and does not answer it yet.
  await page.route(`${API}/**`, () => new Promise(() => undefined));
  await saveBoard(page, 'allTime', '2026-03-05T12:00:00Z');
  await openGame(page);
  await expect(board(page)).toContainText('Record to beat');
  await expect(board(page)).toContainText('5 March');
  await expect(board(page)).toContainText('Ada 22,117');
  await expect(board(page)).toContainText(/^.*\w+ season, \d+ \w+ left/);
  // Nothing claims to be connected, and nobody is asked to wait.
  await expect(page.locator('.status-light.connected')).toHaveCount(0);
  await expect(page.getByText(/waking|wait/i)).toHaveCount(0);

  await page.getByRole('button', { name: 'Ranks' }).click();
  await expect(page.getByRole('status')).toHaveText('Getting the latest scores...');
  await page.getByRole('button', { name: 'All-Time' }).click();
  await expect(page.getByText('As of 5 March.')).toBeVisible();
  await expect(page.locator('.runner-list li')).toHaveCount(2);
});

test('fresh records replace the saved ones', async ({ page }) => {
  await saveBoard(page, 'allTime', '2026-03-05T12:00:00Z');
  await page.route(`${API}/api/leaderboard*`, (route) => route.fulfill({
    json: { success: true, period: 'allTime', leaderboard: [{ id: 'c', username: 'Kepler', highScore: 30_000 }] },
  }));
  await openGame(page);
  await goOnline(page);
  await expect(board(page)).toContainText('Kepler 30,000');
  await expect(board(page)).not.toContainText('Ada');
  await expect(board(page)).not.toContainText('5 March');
  await expect(board(page).locator('.status-light.connected')).toBeVisible();
});

test('a saved board of another month is not shown as this season', async ({ page }) => {
  await saveBoard(page, 'season', '2026-03-05T12:00:00Z');
  await sleepServer(page);
  await openGame(page);
  await page.getByRole('button', { name: 'Ranks' }).click();
  await expect(page.getByRole('alert')).toContainText("Can't load the leaderboard");
  await expect(page.getByText('Ada')).toHaveCount(0);
});

test('damaged records in the browser do not stop the page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('scr:board:allTime', '{"at":"yesterday","leaderboard":[{"username":7}]}'));
  await sleepServer(page);
  await openGame(page);
  await expect(page.getByRole('button', { name: 'Start engine' })).toBeVisible();
  expect(await state(page, (s) => s.records)).toBeNull();
});

test('without a graphics chip the pictures and the heading are the start page', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof getContext>) {
      return this.closest('.dock') ? null : getContext.apply(this, args);
    } as typeof getContext;
  });
  await openGame(page);
  await expect(page.locator('.dock-plate')).toBeVisible();
  await expect(page.locator('.dock-ship')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(255, 255, 255)');
  await startRun(page);
  await expect(page.locator('.dock')).toBeHidden();
});

test('the ship flies out of the drawn hangar, and it is there again after the run', async ({ page }) => {
  test.slow();
  // The test build draws the scene without a graphics chip only if it is asked to. Small, because that is slow.
  await page.setViewportSize({ width: 480, height: 520 });
  await page.goto('./?dock');
  await expect(page.locator('.dock-drawn')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await waitForScene(page);
  // The ship of the run stays hidden in its place until the one from the hangar is there. It doesn't come up from below.
  await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    const seen: { hidden: boolean; away: number }[] = [];
    Object.assign(window, { seen });
    scene.events.on('postupdate', () => {
      if (scene.sim) seen.push({ hidden: scene.ship.alpha < 1, away: scene.ship.y - scene.sim.shipY });
    });
  });
  // Nothing else flies, because a ship that is hit blinks.
  await startQuietRun(page);
  await expect(page.locator('.dock')).toBeHidden({ timeout: 15_000 });
  await page.waitForFunction(() => (window as unknown as { seen: { hidden: boolean }[] }).seen.at(-1)?.hidden === false);
  const seen = await page.evaluate(() => (window as unknown as { seen: { hidden: boolean; away: number }[] }).seen);
  expect(seen[0].hidden).toBe(true);
  expect(seen.every(({ away }) => away === 0)).toBe(true);
  // Once it shows, it stays.
  expect(seen.slice(seen.findIndex(({ hidden }) => !hidden)).every(({ hidden }) => !hidden)).toBe(true);

  await page.evaluate(() => window.__scr.store.getState().setGameState('MENU'));
  await expect(page.locator('.dock canvas')).toBeVisible();
});

test('a pause during the launch does not lose the ship', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 480, height: 520 });
  await page.goto('./?dock');
  await expect(page.locator('.dock-drawn')).toHaveCount(1, { timeout: 30_000 });
  await startRun(page);
  await page.evaluate(() => window.__scr.store.getState().togglePause());
  await expect(page.locator('.dock')).toBeHidden({ timeout: 15_000 });
  await page.waitForFunction(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).ship.alpha === 1);
  expect(await state(page, (s) => s.gameState)).toBe('PAUSED');
});

test('pictures that arrive late do not disturb a run', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 480, height: 520 });
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route(/hangar-.*\.webp/, async (route) => {
    await arrived;
    await route.continue();
  });
  await page.goto('./?dock', { waitUntil: 'commit' });
  await startRun(page);
  arrive();
  await page.waitForTimeout(3000);
  await expect(page.locator('.dock-drawn')).toHaveCount(0);
  await page.evaluate(() => window.__scr.store.getState().setGameState('MENU'));
  await expect(page.locator('.dock-drawn')).toHaveCount(1, { timeout: 30_000 });
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('a run starts without the flight', async ({ page }) => {
    await openGame(page);
    await startRun(page);
    expect(await page.locator('.dock').evaluate((dock) => dock.className)).toContain('dock-gone');
  });
});
