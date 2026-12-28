import { expect, test } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { finishRun, openGame, playFor, startQuietRun } from './helpers';

test('the menu fits a phone and nothing is cut off sideways', async ({ page }) => {
  await openGame(page);
  for (const name of ['Start engine', 'Upgrades', 'Hangar', 'Records', 'Ranks', 'Withdraw', 'Guide']) {
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
  for (const name of ['Upgrades', 'Hangar', 'Records', 'Ranks', 'Withdraw', 'Guide']) {
    await page.getByRole('button', { name }).tap();
    const panel = page.locator('.crt-panel');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    const exit = page.getByRole('button', { name: /^Exit/ });
    await exit.scrollIntoViewIfNeeded();
    await exit.tap();
  }
});

test('touch steers the ship, and the pause button works', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const shipX = () => page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).ship.x);
  const start = await shipX();
  const { width, height } = page.viewportSize()!;

  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: width * 0.8, y: height * 0.6 }] });
  await playFor(page, 200);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const right = await shipX();
  expect(right).toBeGreaterThan(start + 20);
  await playFor(page, 300);
  expect(Math.abs((await shipX()) - right)).toBeLessThan(40);

  await page.getByRole('button', { name: 'Pause' }).tap();
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Resume' }).tap();
  await finishRun(page);
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();
});
