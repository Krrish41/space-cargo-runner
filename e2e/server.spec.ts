import { expect } from '@playwright/test';
import { E2E_ADMIN_PASSWORD } from '../scripts/test-env.mjs';
import { API, crash, flyRun, giveCredits, goOnline, openGame, playFor, serverPilot, sleepServer, startQuietRun, state, test } from './helpers';

const pendingRuns = () => localStorage.getItem('scr:pendingRuns');

test('the server plays a run again, credits it once, and shows it on the leaderboard', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  const run = await flyRun(page);

  await expect.poll(async () => (await serverPilot(page)).highScore).toBe(run.score);
  const saved = await serverPilot(page);
  // The bonus of a mission can come on top, and both sides must agree on it.
  await expect.poll(() => state(page, (s) => s.user.coins)).toBe(saved.coins);
  expect(saved.coins).toBeGreaterThanOrEqual(run.coins);

  await page.reload();
  await goOnline(page);
  expect((await serverPilot(page)).coins).toBe(saved.coins);
  await expect(page.locator('.wallet-credits')).toContainText(String(saved.coins));

  // The other tests score runs too, so this pilot need not be on top.
  const board = page.waitForResponse(/\/api\/leaderboard\?period=weekly/);
  await page.getByRole('button', { name: 'Ranks' }).click();
  await page.getByRole('button', { name: 'Weekly' }).click();
  const body = await (await board).text();
  await expect(page.locator('.runner-list li').first()).toBeVisible();
  expect(body).not.toContain(saved.id);
});

test('a first run played while the server sleeps is kept and sent later', async ({ page }) => {
  const wake = await sleepServer(page);
  await openGame(page);
  await expect(page.getByText(/You can still play/)).toBeVisible();
  const run = await flyRun(page);
  await expect(page.getByText(/Saved on this device/)).toBeVisible();

  // Closing the tab must not lose it either.
  await page.reload();
  await expect(page.locator('.wallet-credits')).toContainText(String(run.coins));

  await wake();
  await goOnline(page);
  await expect.poll(async () => (await serverPilot(page)).highScore).toBe(run.score);
  // The server knows it a moment before its answer is back here.
  await expect.poll(() => page.evaluate(pendingRuns)).toBe('[]');
});

test('a returning pilot can play without the server for as long as there are tickets', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('scr:tickets') ?? '{}').tickets?.length)).toBe(10);
  // A pilot of long standing, who may not hand in runs without a ticket any more.
  const wake = await sleepServer(page);
  await page.reload();
  const run = await flyRun(page);

  await page.evaluate(() => {
    const stock = JSON.parse(localStorage.getItem('scr:tickets')!);
    localStorage.setItem('scr:tickets', JSON.stringify({ ...stock, tickets: [] }));
  });
  await page.getByRole('button', { name: 'Return to menu' }).click();
  const practice = await flyRun(page);
  expect(practice.practice).toBe(true);
  await expect(page.getByText(/Practice run/)).toBeVisible();
  await expect(page.getByText(/Credits Earned/)).toBeHidden();

  await wake();
  await page.reload();
  await goOnline(page);
  await expect.poll(async () => (await serverPilot(page)).highScore).toBe(run.score);
});

test('a new release does not reload the page in the middle of a run', async ({ page }) => {
  // The server wakes up during the run. Only then does the page load the code for the live feed, whose file is gone.
  const wakeServer = await sleepServer(page);
  let missing = 0;
  await page.route(/\/assets\/esm-.*\.js/, (route) => {
    missing += 1;
    return route.fulfill({ status: 404 });
  });
  await openGame(page);
  await startQuietRun(page);
  await wakeServer();
  await goOnline(page);
  await expect.poll(() => missing).toBeGreaterThan(0);
  await playFor(page, 1000);
  expect(await state(page, (s) => s.gameState)).toBe('PLAYING');
});

test('a run is not credited twice when the answer gets lost', async ({ page }) => {
  let lost = 0;
  await page.route(`${API}/api/user/sync`, async (route) => {
    if (lost === 0) {
      lost += 1;
      await route.fetch(); // the server gets it, the browser never hears back
      await route.abort();
    } else await route.continue();
  });
  await openGame(page);
  await goOnline(page);
  await flyRun(page);
  const shown = await state(page, (s) => s.user.coins);

  await expect.poll(() => page.evaluate(pendingRuns), { timeout: 20_000 }).toBe('[]');
  expect(lost).toBe(1);
  expect((await serverPilot(page)).coins).toBe(shown);
  expect(await state(page, (s) => s.user.coins)).toBe(shown);
});

test('another player sees a finished run in the live feed', async ({ page, browser }) => {
  await openGame(page);
  await goOnline(page);
  const other = await (await browser.newContext()).newPage();
  await openGame(other);
  await goOnline(other);
  const name = (await page.locator('.pilot-name').textContent())!;
  await flyRun(page);
  await expect(other.locator('.comms-item', { hasText: name })).toHaveCount(1);
  await expect(other.locator('.comms-item', { hasText: name })).toContainText('now');
  await other.context().close();
});

test('missions and achievements come from the server, so another browser shows them too', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await flyRun(page);
  await expect.poll(async () => (await serverPilot(page)).highScore).toBeGreaterThan(0);
  const here = await state(page, (s) => s.progress);
  expect([here.today.runs, here.ever.runs]).toEqual([1, 1]);
  await page.evaluate(() => localStorage.removeItem('scr:progress'));
  await openGame(page);
  await goOnline(page);
  expect(await state(page, (s) => s.progress)).toEqual(here);
  await page.getByRole('button', { name: 'Records' }).click();
  await expect(page.locator('.daily-row')).toHaveCount(3);
  await expect(page.locator('.achievement-card')).toHaveCount(17);
  await expect(page.locator('.achievement-card', { hasText: 'Frequent Flyer' })).toContainText('1 / 10');
});

test('another player sees a finished run on the open leaderboard without loading it again', async ({ page, browser }) => {
  await openGame(page);
  await goOnline(page);
  const other = await (await browser.newContext()).newPage();
  // Its server knows nobody yet, so whatever appears has come in live.
  let loads = 0;
  await other.route(`${API}/api/leaderboard?period=season*`, async (route) => {
    loads += 1;
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), leaderboard: [] } });
  });
  await openGame(other);
  await goOnline(other);
  await other.getByRole('button', { name: 'Ranks' }).click();
  await expect(other.locator('.season-info')).toContainText(/^\w+ season, \d+ \w+ left\./);

  // Pilots of other tests may finish a run at the same time, so the board is not always empty.
  const name = (await page.locator('.pilot-name').textContent())!;
  await expect(other.locator('.runner-list li', { hasText: name })).toHaveCount(0);
  const { score } = await flyRun(page);
  await expect(other.locator('.runner-list li', { hasText: name })).toHaveText(`${name}${score.toLocaleString('en')}`);
  expect(loads).toBe(1);
  await other.context().close();
});

test('the end screen puts a record first, and the first place of the season above it', async ({ page }) => {
  let others: object[] = [{ id: 'somebody', username: 'Ada', highScore: 10_000_000 }];
  await page.route(`${API}/api/leaderboard?period=season*`, async (route) => {
    const response = await route.fetch();
    const own = await state(page, ({ user, lastRun }) => ({ id: user.publicId, username: user.username, highScore: lastRun?.score }));
    await route.fulfill({ response, json: { ...(await response.json()), leaderboard: [...others, own] } });
  });
  await openGame(page);
  await goOnline(page);
  const asked = page.waitForResponse(/period=season/);
  await flyRun(page);
  await asked;
  await expect(page.getByRole('heading', { name: 'Critical failure' })).toBeVisible();

  others = [];
  await page.getByRole('button', { name: 'Return to menu' }).click();
  await flyRun(page);
  await expect(page.getByRole('heading', { name: 'First place this season' })).toHaveCSS('-webkit-text-fill-color', 'rgb(255, 209, 102)');

  // Any distance beats this. The server refuses a run in which nothing appears, so it cannot lead.
  await page.getByRole('button', { name: 'Return to menu' }).click();
  await page.evaluate(() => window.__scr.store.setState(({ user }) => ({ user: { ...user, highScore: 1 } })));
  await startQuietRun(page);
  await playFor(page, 500);
  await crash(page);
  await expect(page.getByRole('heading', { name: 'New record' })).toBeVisible();
  await expect(page.locator('.failure-reason')).toHaveText('Run ended: hull at zero, an asteroid was the last hit.');
});

test('upgrades cost what they say, and a refused one costs nothing', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await giveCredits(page, 200);

  await page.getByRole('button', { name: 'Upgrades' }).click();
  const shield = page.locator('.upgrade-hull').getByRole('button');
  await page.route(`${API}/api/ship/upgrade`, (route) => route.fulfill({ status: 500, json: { success: false, message: 'Try again later' } }));
  await shield.click();
  await expect(page.getByRole('alert')).toHaveText('Try again later');
  expect(await state(page, (s) => s.user.coins)).toBe(200);

  await page.unroute(`${API}/api/ship/upgrade`);
  await shield.click();
  await expect(page.locator('.upgrade-hull')).toContainText('HP 200');
  await expect(page.locator('.credit-balance')).toContainText('50');
  expect((await serverPilot(page)).coins).toBe(50);
  await expect(shield).toBeDisabled();
});

test('the leaderboard offers a retry when it cannot load', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await page.route(`${API}/api/leaderboard*`, (route) => route.abort());
  await page.getByRole('button', { name: 'Ranks' }).click();
  await expect(page.getByRole('alert')).toContainText("Can't load the leaderboard");
  await page.unroute(`${API}/api/leaderboard*`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toBeHidden();
});

test('every screen opens and Escape leaves it', async ({ page }) => {
  await openGame(page);
  for (const [button, heading] of [
    ['Upgrades', 'Ship upgrades'], ['Hangar', 'Ship hangar'], ['Records', 'Pilot records'],
    ['Ranks', 'Top runners'], ['Withdraw', 'Withdraw funds'], ['Guide', 'Pilot manual'],
  ]) {
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Start engine' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Guide' }).click();
  const broken = await page.locator('.manual-sprite').evaluateAll((images) => (images as HTMLImageElement[]).filter((image) => image.naturalWidth === 0).length);
  expect(broken).toBe(0);
});

test('damaged data in the browser is replaced by what the server has', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await giveCredits(page, 200);
  await page.evaluate(() => {
    localStorage.setItem('scr:profile', '{"user":{},"shieldLevel":"x"}');
    localStorage.setItem('scr:pendingRuns', '[null,{"runId":7}]');
    localStorage.setItem('scr:tickets', '{"tickets":[null]}');
    localStorage.setItem('selectedSkinId', 'no-such-skin');
  });
  await page.reload();
  await goOnline(page);
  await expect(page.locator('.wallet-credits')).toContainText('200');
  await flyRun(page);
});

test('the admin panel offers a retry, and saves a pilot without changes', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  const { username } = await serverPilot(page);
  await page.goto('./#/admin');
  await page.route(`${API}/api/admin/analytics*`, (route) => route.abort());
  await page.getByRole('textbox', { name: 'Admin password' }).fill(E2E_ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Access dashboard' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.unroute(`${API}/api/admin/analytics*`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Total pilots')).toBeVisible();

  await page.route(`${API}/api/admin/config*`, (route) => route.abort());
  await page.getByRole('button', { name: 'Config' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save config' })).toBeHidden();
  await page.unroute(`${API}/api/admin/config*`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Save config' })).toBeVisible();

  await page.getByRole('button', { name: 'Users' }).click();
  await page.getByRole('textbox', { name: 'Search pilots' }).fill(username);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.locator('.admin-table tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeHidden();
});

test('the admin changes a role and the check by hand, with the keyboard and with a click', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  const { username } = await serverPilot(page);
  await page.goto('./#/admin');
  await page.getByRole('textbox', { name: 'Admin password' }).fill(E2E_ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Access dashboard' }).click();
  await page.getByRole('button', { name: 'Users' }).click();
  await page.getByRole('textbox', { name: 'Search pilots' }).fill(username);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.locator('.admin-table tbody tr')).toHaveCount(1);

  const edit = page.getByRole('button', { name: 'Edit' });
  const save = page.getByRole('button', { name: 'Save changes' });
  const roles = page.getByRole('radiogroup', { name: 'Role' });
  const byHand = page.getByRole('checkbox', { name: 'Check every withdrawal by hand' });
  await edit.click();
  await expect(roles.getByRole('radio', { name: 'player' })).toBeChecked();
  await expect(byHand).not.toBeChecked();
  await roles.getByRole('radio', { name: 'player' }).focus();
  await page.keyboard.press('ArrowRight');
  await byHand.focus();
  await page.keyboard.press('Space');
  await save.click();
  await expect(page.locator('.admin-table .tag.admin')).toBeVisible();

  await edit.click();
  await expect(roles.getByRole('radio', { name: 'admin' })).toBeChecked();
  await expect(byHand).toBeChecked();
  await roles.getByText('player').click();
  await page.getByText('Check every withdrawal by hand').click();
  await save.click();
  await expect(page.locator('.admin-table .tag.admin')).toBeHidden();
  await edit.click();
  await expect(roles.getByRole('radio', { name: 'player' })).toBeChecked();
  await expect(byHand).not.toBeChecked();
});

test('admin panel: login, wrong password, search and settings', async ({ page }) => {
  await page.goto('./#/admin');
  await page.getByRole('textbox', { name: 'Admin password' }).fill('wrong');
  await page.getByRole('button', { name: 'Access dashboard' }).click();
  await expect(page.locator('.admin-error')).toHaveText('Invalid credentials');
  await page.getByRole('textbox', { name: 'Admin password' }).fill(E2E_ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Access dashboard' }).click();
  await expect(page.getByText('Total pilots')).toBeVisible();
  await expect(page.getByText('Withdrawals are on.')).toBeVisible();

  await page.getByRole('button', { name: 'Users' }).click();
  await page.getByRole('textbox', { name: 'Search pilots' }).fill('no-such-pilot-name');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('No pilots found.')).toBeVisible();

  for (const tab of ['Sessions', 'Claims']) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator('.admin-table')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Config' }).click();
  await page.getByRole('button', { name: 'Save config' }).click();
  await expect(page.getByText('Saved')).toBeVisible();

  // The blockchain does not answer. The admin reads that, also on a phone, and still sees the numbers.
  const message = `Withdrawals do not work right now: no answer from the contract 0x${'8b'.repeat(20)}.`;
  await page.route(`${API}/api/admin/withdrawals`, (route) => route.fulfill({ json: { ok: false, message } }));
  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByRole('alert')).toContainText(message);
  await expect(page.getByText('Total pilots')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.getByRole('alert').evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // An expired login goes back to the login form instead of showing errors.
  await page.evaluate(() => localStorage.setItem('scr_admin_token', 'expired'));
  await page.getByRole('button', { name: 'Users' }).click();
  await expect(page.getByRole('textbox', { name: 'Admin password' })).toBeVisible();
});
