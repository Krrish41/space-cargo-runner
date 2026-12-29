import { expect, test } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { crash, openGame, playFor, startQuietRun } from './helpers';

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

for (const [name, width, height] of [['a small phone', 360, 640], ['a phone held sideways', 740, 360], ['a tablet', 820, 1180]] as const) {
  test(`every button can be reached on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openGame(page);
    /** On the screen as a whole, without scrolling, and with nothing on top. */
    const reach = async (button: string) => {
      const found = page.getByRole('button', { name: button }).last();
      await expect(found).toBeInViewport({ ratio: 1 });
      await found.tap({ trial: true });
    };
    for (const button of ['Start engine', 'Upgrades', 'Withdraw', 'Guide', 'Link wallet']) await reach(button);

    await startQuietRun(page);
    await reach('Pause');
    // The ship and the thumbs are in the lower half.
    expect((await page.getByRole('button', { name: 'Pause' }).boundingBox())!.y).toBeLessThan(height / 3);
    const free = await page.locator('.hud-bar-text, .hud-dashboard-center .stat-value').evaluateAll((parts) =>
      parts.every((part) => {
        const { left, right, top, bottom } = part.getBoundingClientRect();
        // The HUD lets clicks through, so what lies on top of it is found with that switched off.
        const cockpit = part.closest<HTMLElement>('.hud-cockpit')!;
        cockpit.style.pointerEvents = 'auto';
        const above = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        cockpit.style.pointerEvents = '';
        return left >= 0 && right <= innerWidth && cockpit.contains(above);
      }));
    expect(free).toBe(true);

    await page.getByRole('button', { name: 'Pause' }).tap();
    for (const button of ['Resume', 'Abort run', 'Sound', 'Music']) await reach(button);
    await page.getByRole('main').getByRole('button', { name: 'Resume' }).tap();
    // A first good run unlocks a lot, which makes the report long.
    await page.evaluate(() => {
      Object.assign((window.__scr.game.scene.getScene('MainScene') as MainScene).sim!, { distance: 800, cargo: 12 });
    });
    await crash(page);
    for (const button of ['Return to menu', 'Play again']) await reach(button);
  });
}

test('touch steers the ship, and the pause button works', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const shipX = () => page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!.shipX);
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
  await crash(page);
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();
});
