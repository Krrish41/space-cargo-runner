import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { connectWallet, installWallet } from './fake-wallet';
import { API, goOnline, openGame, serverPilot, state, test } from './helpers';

const steel = (page: Page) => page.getByRole('button', { name: /Liquid Steel/ });
const box = (page: Page) => page.locator('.paint-box');
const openHangar = (page: Page) => page.getByRole('button', { name: 'Hangar', exact: true }).click();
const paintsOf = async (page: Page) => (await serverPilot(page)).paints;

async function linkedPilot(page: Page) {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  return wallet;
}

test('a paint is bought with one press, worn at once, and seen by everybody', async ({ page }) => {
  const wallet = await linkedPilot(page);
  await openHangar(page);
  await steel(page).click();
  await expect(box(page)).toContainText('You have 250 SCR. The 100 SCR are destroyed');
  await page.getByRole('button', { name: 'Buy for 100 SCR' }).click();
  await expect(box(page)).toContainText('Liquid Steel is on your ship');
  await expect(steel(page)).toContainText('Equipped');
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect(await paintsOf(page)).toEqual(['steel']);

  // The colour below it is one press away, and so is the paint.
  await page.getByRole('button', { name: /Standard Courier/ }).click();
  await expect(steel(page)).toContainText('Available');
  await expect.poll(async () => (await serverPilot(page)).paint).toBe('');
  await steel(page).click();
  await expect.poll(async () => (await serverPilot(page)).paint).toBe('steel');

  // The boards of the server name the paint of each pilot (see the API tests).
  const leaderboard = [{ id: 'a', username: 'Ada', highScore: 900, paint: 'steel' }, { id: 'b', username: 'Io', highScore: 800, paint: '' }];
  await page.route(`${API}/api/leaderboard*`, (route) => route.fulfill({ json: { success: true, period: new URL(route.request().url()).searchParams.get('period'), leaderboard } }));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Ranks' }).click();
  await expect(page.locator('.runner-list .paint-mark')).toHaveCount(1);
  await expect(page.locator('.runner-list li').first().locator('.paint-mark')).toHaveAttribute('title', 'Liquid Steel');
});

test('what is missing is said in one sentence with one button', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await openHangar(page);
  await steel(page).click();
  await expect(box(page)).toContainText('costs 100 SCR');
  await expect(box(page).getByRole('button', { name: 'Link wallet' })).toBeVisible();
});

test('too little SCR, no SCAI and a refusal cost nothing', async ({ page }) => {
  const wallet = await linkedPilot(page);
  await wallet.hold({ scr: 40 });
  await openHangar(page);
  await steel(page).click();
  await expect(box(page)).toContainText('You have 40 of 100 SCR.');
  await box(page).getByRole('button', { name: 'Withdraw credits' }).click();
  await expect(page.getByRole('heading', { name: 'Withdraw funds' })).toBeVisible();

  await wallet.hold({ scr: 250, scai: 0 });
  await page.getByRole('button', { name: 'Ship paints' }).click();
  await steel(page).click();
  await expect(box(page)).toContainText('The network fee is paid in SCAI, and your wallet has none.');
  await wallet.hold({ scai: 1 });
  await box(page).getByRole('button', { name: 'Check again' }).click();
  wallet.refuse('eth_sendTransaction');
  await page.getByRole('button', { name: 'Buy for 100 SCR' }).click();
  await expect(box(page)).toContainText('You cancelled the payment. Nothing was paid.');
  expect(await paintsOf(page)).toEqual([]);
  wallet.refuse('');
  await page.getByRole('button', { name: 'Buy for 100 SCR' }).click();
  await expect(box(page)).toContainText('Liquid Steel is on your ship');
});

test('a payment survives a closed page', async ({ page }) => {
  const wallet = await linkedPilot(page);
  await wallet.hold({ mined: false });
  await openHangar(page);
  await steel(page).click();
  await page.getByRole('button', { name: 'Buy for 100 SCR' }).click();
  await expect(box(page)).toContainText('Your payment is on its way.');
  await page.reload();
  expect(await paintsOf(page)).toEqual([]);
  // Still on its way: the hangar goes on waiting instead of offering to pay again.
  await goOnline(page);
  await openHangar(page);
  await expect(box(page)).toContainText('Your payment is on its way.');
  await wallet.hold({ mined: true });
  await expect(box(page)).toContainText('Liquid Steel is on your ship');
  expect(wallet.count('eth_sendTransaction')).toBe(1);
});

test('a payment that the page never learned of is found when the hangar opens', async ({ page }) => {
  const wallet = await linkedPilot(page);
  await wallet.hold({ mined: false });
  await openHangar(page);
  await steel(page).click();
  await page.getByRole('button', { name: 'Buy for 100 SCR' }).click();
  await expect(box(page)).toContainText('Your payment is on its way.');
  await page.evaluate(() => localStorage.removeItem('scr:payments'));
  await page.reload();
  await wallet.hold({ mined: true });
  await goOnline(page);
  await openHangar(page);
  await expect(box(page)).toContainText('Liquid Steel is on your ship');
  expect(await state(page, (s) => s.user.paints)).toEqual(['steel']);
  expect(wallet.count('eth_sendTransaction')).toBe(1);
});
