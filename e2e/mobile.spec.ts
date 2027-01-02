import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { crash, openGame, playFor, startQuietRun, test } from './helpers';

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

test('the guide of a phone is about touch, and says what the signs in a run mean', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Guide' }).tap();
  await expect(page.locator('.manual-gauges')).toHaveText(/hull.*fuel.*rank.*distance.*credits.*score/);
  await expect(page.getByText(/Hold the left or right half of the screen to steer/)).toBeVisible();
  await expect(page.getByText(/Arrow keys/)).toHaveCount(0);
});

test('the longest names and scores fit on the leaderboard of the smallest phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const wide = 'W'.repeat(20);
  const leaderboard = Array.from({ length: 10 }, (_, i) => ({ id: `pilot-${i}`, username: wide, highScore: 1_234_567 - i }));
  await page.route('**/api/leaderboard*', (route) => route.fulfill({
    json: { success: true, period: 'season', season: { id: 202609, secondsLeft: 20 * 86_400, lastWinner: leaderboard[0] }, leaderboard },
  }));
  await openGame(page);
  await page.getByRole('button', { name: 'Ranks' }).tap();
  // Where the commas stand depends on the language of the browser.
  await expect(page.locator('.season-info')).toHaveText(/^September season, 20 days left\. Last winner: W{20} with [\d,.]{9,}\.$/);
  await expect(page.locator('.runner-list li')).toHaveCount(10);
  const cutOff = await page.locator('.crt-panel, .crt-panel *').evaluateAll((parts) =>
    parts.filter((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline').map((part) => part.className));
  expect(cutOff).toEqual([]);
  // Three tabs side by side, each in one line.
  const tabs = await page.locator('.leaderboard-tabs button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()));
  expect(new Set(tabs.map(({ top }) => top)).size).toBe(1);
  expect(tabs.every(({ height }) => height < 50)).toBe(true);
  const exit = page.getByRole('button', { name: /^Exit/ });
  await exit.scrollIntoViewIfNeeded();
  await exit.tap();
  await expect(page.getByRole('button', { name: 'Start engine' })).toBeVisible();
});

const NO_NOTCH = { left: 0, right: 0, top: 0, bottom: 0 };

const TOOLBAR = 75;

/**
 * Writes into the styles what a browser on a computer does not have: the sizes of a notch, and a `vh`
 * that also counts what lies under the toolbar. Returns how often a notch was found.
 */
async function likeOnAPhone(page: Page, notch: typeof NO_NOTCH) {
  let places = 0;
  const taller = 1 + TOOLBAR / page.viewportSize()!.height;
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/([\d.]+)vh/g, (_, size: string) => `${Number(size) * taller}vh`)
      .replace(/env\(safe-area-inset-(\w+)[^)]*\)/g, (_, side: keyof typeof notch) => {
        places += 1;
        return `${notch[side]}px`;
      });
    await route.fulfill({ response, body });
  });
  return () => places;
}

for (const [name, width, height, notch] of [
  ['a small phone', 360, 640, NO_NOTCH],
  ['a phone with a notch', 390, 844, { left: 0, right: 0, top: 47, bottom: 34 }],
  ['a small phone held sideways', 667, 375, NO_NOTCH],
  ['a phone with a notch held sideways', 812, 340, { left: 50, right: 50, top: 0, bottom: 21 }],
  ['a tablet', 820, 1180, NO_NOTCH],
] as const) test.describe(name, () => {
  // Only places are measured here, so the picture need not be sharp. That saves most of the drawing.
  test.use({ viewport: { width, height }, deviceScaleFactor: 1 });

  test('every button can be reached', async ({ page }) => {
    const places = await likeOnAPhone(page, notch);
    await openGame(page);
    expect(places()).toBeGreaterThan(0);
    /** On the screen as a whole, clear of the notch, without scrolling, and with nothing on top. */
    const reach = async (button: string) => {
      const found = page.getByRole('button', { name: button }).last();
      await expect(found).toBeVisible();
      const box = (await found.boundingBox())!;
      expect(box.x, button).toBeGreaterThanOrEqual(notch.left);
      expect(box.y, button).toBeGreaterThanOrEqual(notch.top);
      expect(box.x + box.width, button).toBeLessThanOrEqual(width - notch.right);
      expect(box.y + box.height, button).toBeLessThanOrEqual(height - notch.bottom);
      await found.tap({ trial: true });
    };
    for (const button of ['Start engine', 'Upgrades', 'Withdraw', 'Guide', 'Link wallet']) await reach(button);

    await startQuietRun(page);
    await reach('Pause');
    // The ship and the thumbs are in the lower half.
    expect((await page.getByRole('button', { name: 'Pause' }).boundingBox())!.y).toBeLessThan(height / 3);
    // A long run of an upgraded ship has the longest texts.
    await page.evaluate(() => {
      const { sim } = window.__scr.game.scene.getScene('MainScene') as MainScene;
      Object.assign(sim!, { distance: 12345, cargo: 123, coins: 1230, health: 1100, maxHealth: 1100, fuel: 1100, maxFuel: 1100 });
      sim!.powerUpEnds.set('Double Score', sim!.elapsedMs + 60_000);
      window.__scr.store.setState({ maxHealth: 1100, maxFuel: 1100 });
    });
    await expect(page.locator('.powerup-pill')).toBeVisible();
    await expect(page.locator('.hud-bar-hull')).toContainText('1100/1100');
    const covered = await page.locator('.hud-bar-text, .hud-dashboard-center, .hud-dashboard-center .stat-value, .powerup-pill strong').evaluateAll((parts, sides) =>
      parts.filter((part) => {
        const { left, right, top, bottom } = part.getBoundingClientRect();
        // The HUD lets clicks through, so what lies on top of it is found with that switched off.
        const cockpit = part.closest<HTMLElement>('.hud-cockpit')!;
        cockpit.style.pointerEvents = 'auto';
        const above = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        cockpit.style.pointerEvents = '';
        return left < sides.left || right > innerWidth - sides.right || !cockpit.contains(above);
      }).map((part) => part.textContent), notch);
    expect(covered).toEqual([]);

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
});

test('touch steers the ship, and the pause button works', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test hold a finger down.');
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

/** A sound device as strict as on an iPhone: it starts only inside a finished touch, and a phone call stops it. */
function strictSound() {
  const nothing = () => undefined;
  const change = { setValueAtTime: nothing, linearRampToValueAtTime: nothing, exponentialRampToValueAtTime: nothing, cancelScheduledValues: nothing };
  const node = () => ({
    frequency: change, gain: change, delayTime: change, threshold: change, knee: change, ratio: change, attack: change, release: change,
    connect: (next: unknown) => next, disconnect: nothing, start: nothing, stop: nothing,
  });
  const device = {
    state: 'suspended',
    currentTime: 0,
    createOscillator: node,
    createGain: node,
    createDelay: node,
    createBiquadFilter: node,
    createDynamicsCompressor: node,
    close: () => Promise.resolve(),
    resume: () => {
      if (window.event?.type !== 'touchend') return Promise.reject(new Error('Not inside a tap'));
      device.state = 'running';
      return Promise.resolve();
    },
  };
  Object.assign(window, { device, AudioContext: function AudioContext() { return device; } });
}

test('sound starts with the first tap, and comes back after a phone call', async ({ page }) => {
  await page.addInitScript(strictSound);
  await openGame(page);
  const sound = () => page.evaluate(() => Reflect.get(window, 'device').state as string);
  await page.getByRole('button', { name: 'Start engine' }).tap();
  await expect.poll(sound).toBe('running');

  await page.evaluate(() => Object.assign(Reflect.get(window, 'device'), { state: 'interrupted' }));
  await page.getByRole('button', { name: 'Pause' }).tap();
  await expect.poll(sound).toBe('running');
});
