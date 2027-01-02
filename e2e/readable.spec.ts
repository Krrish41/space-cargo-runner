/**
 * Goes through every screen and state on a computer and on a phone. Each one is measured, and a
 * picture of it is saved in test-results, to be looked at by a person.
 */
import { expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { E2E_ADMIN_PASSWORD } from '../scripts/test-env.mjs';
import { connectWallet, installWallet } from './fake-wallet';
import { addOldWithdrawals, agePilot, API, crash, giveCredits, goOnline, openGame, sleepServer, startQuietRun, test } from './helpers';

const NAMES = ['Ace One', 'guest_1f0a22bc', 'WWWWWWWWWWWWWWWWWWWW', 'Nova', 'guest_77aa01cd', 'Captain Long-Name', 'Ada', 'Kepler', 'Io', 'Vega'];
const BOARD = NAMES.map((username, i) => ({ id: `pilot-${i}`, username, highScore: 41_250 - i * 3811, paint: ['steel', 'aurora', 'ember', ''][i % 4] }));

/** What makes a screen hard to read or to use: tiny text, text that is cut off, small buttons, and things of unequal height in one row. */
function findProblems(): string[] {
  const problems = new Set<string>();
  const name = (part: Element) => `${part.tagName.toLowerCase()}.${part.className}`;
  const seen = (part: Element) => part.checkVisibility({ opacityProperty: true, visibilityProperty: true });

  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode.textContent!.trim();
    const part = texts.currentNode.parentElement!;
    if (!text || /^(SCRIPT|STYLE)$/.test(part.tagName) || !seen(part)) continue;
    const size = parseFloat(getComputedStyle(part).fontSize);
    if (size < 14) problems.add(`${size.toFixed(1)} px: "${text.slice(0, 30)}" in ${name(part)}`);
  }
  for (const part of document.querySelectorAll('button, input, .mission-chip, .run-summary-grid div, th, td')) {
    if (seen(part) && parseFloat(getComputedStyle(part).fontSize) < 14) problems.add(`under 14 px: ${name(part)}`);
    if (seen(part) && part.clientWidth > 0 && part.scrollWidth > part.clientWidth + 1 && !part.matches('.pilot-name, input')) problems.add(`cut off: ${name(part)} "${part.textContent}"`);
  }
  for (const part of document.querySelectorAll('.stat-value, .credit-balance, .withdraw-balance, .token-address code, .run-summary-grid strong, .wallet-credits strong, td.mono')) {
    if (seen(part) && parseFloat(getComputedStyle(part).fontSize) < 17) problems.add(`a result under 17 px: ${name(part)}`);
  }
  for (const part of document.querySelectorAll('button, a, input:not([type=checkbox])')) {
    const { width, height } = part.getBoundingClientRect();
    if (seen(part) && (width < 43.5 || height < 43.5)) problems.add(`small to tap, ${Math.round(width)} x ${Math.round(height)}: ${name(part)} "${part.textContent}"`);
  }
  for (const part of document.querySelectorAll('select, [type=checkbox], [type=radio]')) {
    if (seen(part) && (part.matches('select') || getComputedStyle(part).appearance !== 'none')) problems.add(`drawn by the browser: ${name(part)}`);
  }
  // What sticks out of its box is cut off or lies on top of something else.
  for (const box of document.querySelectorAll('.crt-panel, .flight-board, .mission-chip, .withdraw-box, .wallet-modal, .player-id-panel, .hud-dashboard-center, .admin-header, .admin-modal')) {
    const { left, right, top, bottom } = box.getBoundingClientRect();
    if (!box.matches('.withdraw-box') && (top < 0 || bottom > innerHeight)) problems.add(`taller than the screen: ${name(box)}`);
    // The light in a paint swatch is wider than the swatch, which cuts it off.
    for (const part of box.querySelectorAll(':not(.paint-swatch > span)')) {
      const edges = part.getBoundingClientRect();
      if (seen(part) && edges.width > 0 && (edges.right > right + 1 || edges.left < left - 1)) problems.add(`sticks out of ${name(box)}: ${name(part)}`);
    }
  }
  // On a computer the report of a usual run fits above its buttons. On a phone it scrolls, and so does one that
  // unlocks and completes everything at once.
  const isUsual = document.querySelectorAll('.game-over-panel li').length < 5;
  const buttons = document.querySelector('.game-over-panel > .button-row')?.getBoundingClientRect();
  for (const box of document.querySelectorAll('.game-over-panel .unlock-callout')) {
    if (buttons && isUsual && innerWidth >= 900 && box.getBoundingClientRect().bottom > buttons.top) problems.add(`under the buttons: "${box.textContent}"`);
  }
  const address = document.querySelector('.token-address code span');
  if (address && innerWidth > 500 && address.scrollWidth > address.clientWidth) problems.add('the address is shortened, although there is room');
  const pilot = document.querySelector('.wallet-panel-container');
  for (const part of document.querySelectorAll('.center-stage > .crt-panel, .neon-title, .hud-dashboard-center, .quick-controls')) {
    if (!pilot || !seen(pilot) || !seen(part) || document.querySelector('.modal-backdrop')) continue;
    const a = pilot.getBoundingClientRect();
    const b = part.getBoundingClientRect();
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) problems.add(`the pilot panel covers ${name(part)}`);
  }
  const title = document.querySelector('.neon-title')?.getBoundingClientRect();
  for (const part of document.querySelectorAll('.flight-board, .mission-strip')) {
    const { left, right, top } = part.getBoundingClientRect();
    if (title && seen(part) && title.top < top && title.bottom > top && title.right > left && title.left < right) problems.add(`${name(part)} covers the name`);
  }
  for (const icon of document.querySelectorAll('button svg')) {
    if (seen(icon) && icon.getBoundingClientRect().width < Number(icon.getAttribute('width')) - 1) problems.add(`a squeezed icon in ${name(icon.parentElement!)} "${icon.parentElement!.textContent}"`);
  }
  // In a flex row, every piece of a sentence becomes a column of its own.
  for (const part of document.querySelectorAll('body *')) {
    if (!seen(part) || !getComputedStyle(part).display.includes('flex')) continue;
    const pieces = [...part.childNodes].map((node) => (node instanceof Text ? 'text' : node.textContent!.trim() && 'element') as string);
    const words = [...part.childNodes].map((node, i) => (node.textContent!.trim() ? pieces[i] : '')).filter(Boolean);
    if (words.join(' ').includes('text element text')) problems.add(`a sentence in columns: ${name(part)} "${part.textContent}"`);
  }
  for (const row of document.querySelectorAll('.button-row, .dashboard-grid, .mission-strip, .run-summary-grid, .withdraw-row, .admin-tabs, .admin-cards, .admin-search')) {
    const parts = [...row.children].filter(seen).map((part) => part.getBoundingClientRect());
    for (const { top, bottom, height } of parts) {
      const neighbours = parts.filter((other) => other.top < bottom - 1 && other.bottom > top + 1);
      if (neighbours.some((other) => Math.abs(other.height - height) > 1)) problems.add(`unequal heights in ${name(row)}: ${parts.map((part) => Math.round(part.height)).join(', ')}`);
    }
  }
  return [...problems];
}

/** Measures the page as it is now and saves its picture. The test goes on, so that one run shows everything. */
async function look(page: Page, info: TestInfo, what: string) {
  // Consolas, the first choice on Windows, is narrower than what phones and Linux use for an address.
  await page.addStyleTag({ content: ":root { --mono: 'Courier New', monospace; }" });
  await page.waitForTimeout(1000); // until things have faded in
  await page.screenshot({ path: info.outputPath(`${what.replaceAll(' ', '-')}.png`) });
  expect.soft(await page.evaluate(findProblems), what).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${what}: runs off the side`).toBeLessThanOrEqual(0);
}

for (const [device, width, height] of [['a computer', 1280, 800], ['a small laptop', 960, 600], ['a phone', 360, 740], ['a phone held sideways', 667, 375]] as const) test.describe(`on ${device}`, () => {
  test.use({ viewport: { width, height }, hasTouch: width < 900 });
  test.slow();

  test('the menu and its screens are readable', async ({ page }, info) => {
    await page.route(`${API}/api/leaderboard*`, (route) => {
      const period = new URL(route.request().url()).searchParams.get('period');
      const season = period === 'season' && { id: 202612, secondsLeft: 9 * 3600, lastWinner: { username: 'Captain Long-Name', highScore: 48_213 } };
      return route.fulfill({ json: { success: true, period, leaderboard: period === 'weekly' ? [] : BOARD, ...(season && { season }) } });
    });
    const at = new Date().toISOString();
    await page.route(`${API}/api/feed`, (route) => route.fulfill({ json: { success: true, feed: BOARD.slice(0, 8).map((run) => ({ ...run, xp: 1, at })) } }));
    await openGame(page);
    await goOnline(page);
    await look(page, info, 'menu');
    for (const button of ['Upgrades', 'Hangar', 'Records', 'Ranks', 'Withdraw', 'Guide']) {
      await page.getByRole('button', { name: button }).click();
      await expect(page.locator('.crt-panel')).toBeVisible();
      await look(page, info, button.toLowerCase());
      if (button === 'Ranks') {
        for (const tab of ['Weekly', 'All-Time']) {
          await page.getByRole('button', { name: tab }).click();
          await look(page, info, `ranks ${tab.toLowerCase()}`);
        }
      }
      await page.keyboard.press('Escape');
    }
    await page.getByTitle('Change name').click();
    await look(page, info, 'rename');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Link wallet' }).click();
    await look(page, info, 'link wallet');
    await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).click();
    await expect(page.locator('.wallet-stage__title')).toBeInViewport({ ratio: 0.9 });
    await look(page, info, 'no wallet found');
  });

  test('a run is readable', async ({ page }, info) => {
    await openGame(page);
    await startQuietRun(page);
    // A long run of an upgraded ship has the longest texts.
    await page.evaluate(() => {
      const { sim } = window.__scr.game.scene.getScene('MainScene') as MainScene;
      Object.assign(sim!, { distance: 12345, cargo: 123, coins: 1230, health: 1100, maxHealth: 1100, fuel: 1100, maxFuel: 1100 });
      sim!.powerUpEnds.set('Double Score', sim!.elapsedMs + 60_000);
      window.__scr.store.setState({ maxHealth: 1100, maxFuel: 1100 });
    });
    await look(page, info, 'run');
    await page.getByRole('button', { name: 'Pause' }).click();
    await look(page, info, 'pause');
    await page.getByRole('main').getByRole('button', { name: 'Resume' }).click();
    await crash(page);
    await look(page, info, 'game over');
    await page.evaluate(() => window.__scr.store.setState(({ lastRun }) => ({ lastRun: { ...lastRun!, newBest: true, firstPlace: true } })));
    await look(page, info, 'game over with a record');
    await page.evaluate(() => window.__scr.store.setState(({ lastRun }) => ({ lastRun: {
      ...lastRun!, unlocked: ['Void Sprinter', 'Aureate Hauler skin'], bonuses: ['180s in flight today: +45 credits', '3,000m in one run: +40 credits', '120 cargo in one run: +300 credits'],
    } })));
    await look(page, info, 'game over with missions');
  });

  test('without the server everything is readable', async ({ page }, info) => {
    await sleepServer(page);
    await openGame(page);
    await expect(page.getByText(/You can still play/)).toBeVisible();
    await look(page, info, 'menu without the server');
    await page.getByRole('button', { name: 'Ranks' }).click();
    await look(page, info, 'ranks without the server');
  });

  async function linkedPilot(page: Page) {
    const wallet = await installWallet(page);
    await openGame(page);
    await goOnline(page);
    // WebKit with a touch screen passes for an iPad, where the game asks the only wallet by itself.
    if (page.context().browser()?.browserType().name() === 'webkit' && width < 900) await page.getByRole('button', { name: 'Link wallet' }).click();
    else await connectWallet(page);
    await expect(page.getByText('LINKED PILOT')).toBeVisible();
    return wallet;
  }

  test('a withdrawal is readable', async ({ page }, info) => {
    const wallet = await linkedPilot(page);
    await agePilot(page);
    await giveCredits(page, 500);
    await look(page, info, 'menu with a wallet');
    await startQuietRun(page);
    await crash(page);
    await page.evaluate(() => window.__scr.store.setState(({ lastRun }) => ({ lastRun: { ...lastRun!, newBest: true, unlocked: ['Void Ace skin'] } })));
    await look(page, info, 'game over with a wallet');
    await page.getByRole('button', { name: 'Withdraw your credits' }).click();
    await expect(page.getByText(/250 SCR/)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Withdraw' }).click();
    await expect(page.getByText(/250 SCR/)).toBeVisible();
    await look(page, info, 'withdraw with a wallet');
    wallet.refuse('eth_sendTransaction');
    await page.getByRole('spinbutton').fill('200');
    await page.locator('.withdraw-btn').click();
    await expect(page.getByText(/You cancelled the transaction/)).toBeVisible();
    await expect(page.locator('.notice-error')).toBeInViewport({ ratio: 0.9 });
    await look(page, info, 'withdraw cancelled');
    wallet.refuse('');
    await page.locator('.withdraw-btn').click();
    await expect(page.locator('.notice-ok')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy address' })).toBeInViewport({ ratio: 0.9 });
    await look(page, info, 'withdraw done');
  });

  test('old withdrawals are readable', async ({ page }, info) => {
    await linkedPilot(page);
    await agePilot(page);
    await addOldWithdrawals(page, [1000, 198]);
    await page.getByRole('button', { name: 'Withdraw' }).click();
    const finish = page.getByRole('button', { name: 'Finish withdrawal' });
    await expect(page.getByText('You have 2 unfinished withdrawals.')).toBeVisible();
    await expect(finish).toBeInViewport({ ratio: 0.9 });
    await look(page, info, 'withdraw old ones');
    await finish.click();
    await expect(page.getByText('One more is waiting')).toBeVisible();
    await expect(finish).toBeInViewport({ ratio: 0.9 });
    await look(page, info, 'withdraw the next one');
  });

  test('the admin panel is readable', async ({ page }, info) => {
    await page.goto('./#/admin');
    await look(page, info, 'admin login');
    await page.getByRole('textbox', { name: 'Admin password' }).fill(E2E_ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Access dashboard' }).click();
    await expect(page.getByText('Withdrawals are on.')).toBeVisible();
    await look(page, info, 'admin overview');
    const menu = page.getByRole('button', { name: 'Menu' });
    const open = async (tab: string) => {
      if (await menu.isVisible()) await menu.click();
      await page.getByRole('button', { name: tab, exact: true }).click();
    };
    if (await menu.isVisible()) {
      await menu.click();
      await look(page, info, 'admin menu');
      await menu.click();
    }
    for (const tab of ['Users', 'Sessions', 'Claims']) {
      await open(tab);
      await expect(page.locator('.admin-table')).toBeVisible();
      await look(page, info, `admin ${tab.toLowerCase()}`);
    }
    await open('Config');
    await expect(page.getByRole('button', { name: 'Save config' })).toBeVisible();
    await look(page, info, 'admin config');
    await open('Users');
    await page.getByRole('button', { name: 'Edit' }).first().click();
    await look(page, info, 'admin edit');
  });
});
