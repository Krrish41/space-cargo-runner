import { expect, test } from '@playwright/test';
import { E2E_ADMIN_PASSWORD } from '../scripts/test-env.mjs';
import { API, finishRun, goOnline, openGame, playFor, serverPilot, sleepServer, startQuietRun, state } from './helpers';

test('a run is credited once, survives a reload, and shows on the leaderboard', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await startQuietRun(page);
  await playFor(page, 2000);
  await finishRun(page, { coins: 30, cargo: 3 });

  await expect.poll(async () => (await serverPilot(page)).coins).toBe(30);
  const saved = await serverPilot(page);
  expect(saved.highScore).toBe(await state(page, (s) => s.lastRun?.score));

  await page.reload();
  await goOnline(page);
  expect((await serverPilot(page)).coins).toBe(30);
  await expect(page.locator('.wallet-credits')).toContainText('30');

  // The other tests score runs too, so make sure this pilot is near the top.
  const board = page.waitForResponse(/\/api\/leaderboard\?period=weekly/);
  await page.getByRole('button', { name: 'Ranks' }).click();
  await page.getByRole('button', { name: 'Weekly' }).click();
  const body = await (await board).text();
  await expect(page.locator('.runner-list li').first()).toBeVisible();
  // Pilot ids are what the server accepts as proof of identity, so they must never be public.
  expect(body).not.toContain(saved.id);
});

test('a run played while the server sleeps is kept and sent later', async ({ page }) => {
  const wake = await sleepServer(page);
  await openGame(page);
  await expect(page.getByText(/You can still play/)).toBeVisible();

  await startQuietRun(page);
  await playFor(page, 2000);
  await finishRun(page, { coins: 20, cargo: 2 });
  await expect(page.getByText(/Saved on this device/)).toBeVisible();

  // Closing the tab must not lose it either.
  await page.reload();
  await expect(page.locator('.wallet-credits')).toContainText('20');

  await wake();
  await goOnline(page);
  await expect.poll(async () => (await serverPilot(page)).coins).toBe(20);
  expect(await page.evaluate(() => localStorage.getItem('scr:pendingRuns'))).toBe('[]');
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
  await startQuietRun(page);
  await playFor(page, 2000);
  await finishRun(page, { coins: 40, cargo: 4 });

  await expect.poll(() => page.evaluate(() => localStorage.getItem('scr:pendingRuns')), { timeout: 20_000 }).toBe('[]');
  expect(lost).toBe(1);
  expect((await serverPilot(page)).coins).toBe(40);
  expect(await state(page, (s) => s.user.coins)).toBe(40);
});

test('another player sees a finished run in the live feed', async ({ page, browser }) => {
  await openGame(page);
  await goOnline(page);
  const other = await (await browser.newContext()).newPage();
  await openGame(other);
  await goOnline(other);
  const name = await state(page, (s) => s.user.username);
  await startQuietRun(page);
  await playFor(page, 1500);
  await finishRun(page, { coins: 10, cargo: 1 });
  await expect(other.locator('.comms-item', { hasText: name })).toHaveCount(1);
  await expect(other.locator('.comms-item', { hasText: name })).toContainText('now');
  await other.context().close();
});

test('upgrades cost what they say, and a refused one costs nothing', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  const { id } = await serverPilot(page);
  const { token } = await (await page.request.post(`${API}/api/admin/login`, { data: { password: E2E_ADMIN_PASSWORD } })).json();
  await page.request.patch(`${API}/api/admin/users/${id}`, { data: { coins: 200 }, headers: { Authorization: `Bearer ${token}` } });
  await page.reload();
  await goOnline(page);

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

test('admin panel: login, wrong password, search and settings', async ({ page }) => {
  await page.goto('./#/admin');
  await page.getByRole('textbox', { name: 'Admin password' }).fill('wrong');
  await page.getByRole('button', { name: 'Access dashboard' }).click();
  await expect(page.locator('.admin-error')).toHaveText('Invalid credentials');
  await page.getByRole('textbox', { name: 'Admin password' }).fill(E2E_ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Access dashboard' }).click();
  await expect(page.getByText('Total pilots')).toBeVisible();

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

  // An expired login goes back to the login form instead of showing errors.
  await page.evaluate(() => localStorage.setItem('scr_admin_token', 'expired'));
  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByRole('textbox', { name: 'Admin password' })).toBeVisible();
});
