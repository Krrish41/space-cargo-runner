import { devices, expect } from '@playwright/test';
import { CONTRACT_ADDRESS } from '../apps/frontend/src/contracts/SpaceCargoToken';
import { connectWallet, installWallet } from './fake-wallet';
import { addOldWithdrawals, adminHeaders, agePilot, API, finishWithdrawalsElsewhere, giveCredits, goOnline, openGame, serverPilot, startQuietRun, state, test } from './helpers';

test('wallet code is only downloaded when it is needed', async ({ page }) => {
  const files: string[] = [];
  page.on('request', (request) => files.push(request.url()));
  await openGame(page);
  await goOnline(page);
  expect(files.filter((url) => /WalletLayer|WithdrawForm|AdminApp/.test(url))).toEqual([]);
  await page.getByRole('button', { name: 'Link wallet' }).click();
  await expect(page.getByRole('dialog', { name: 'Link your wallet' })).toBeVisible();
  // No wallet in this browser: say so instead of failing silently.
  await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).click();
  await expect(page.getByText('MetaMask not detected')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('link a wallet and withdraw credits', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  expect(wallet.count('personal_sign')).toBe(1);
  expect((await state(page, (s) => s.user.walletAddress))?.toLowerCase()).toBe(wallet.address.toLowerCase());

  await agePilot(page);
  await giveCredits(page, 500);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  expect(wallet.count('personal_sign')).toBe(1); // no second signature after a reload

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByText(/250 SCR/)).toBeVisible();
  const amount = page.getByRole('spinbutton');
  const submit = page.locator('.withdraw-btn');
  await amount.fill('50');
  await expect(submit).toBeDisabled(); // below the minimum
  await amount.fill('200');
  await submit.click();
  await expect(page.locator('.token-address')).toHaveText(CONTRACT_ADDRESS); // MetaMask lists a token only after it was imported
  // The address is there to be copied, so it must not look like the game's own font, in which 0 is an O.
  await expect(page.locator('.token-address code')).toHaveCSS('font-family', /Courier/);
  await page.evaluate(() => {
    navigator.clipboard.writeText = (text) => Promise.resolve(void (document.title = text));
  });
  await page.getByRole('button', { name: 'Copy address' }).click();
  await expect(page.getByRole('button', { name: 'Address copied' })).toBeVisible();
  await expect(page).toHaveTitle(CONTRACT_ADDRESS);
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.locator('.withdraw-state').evaluate((notice) => notice.scrollWidth - notice.clientWidth)).toBeLessThanOrEqual(0);
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect((await serverPilot(page)).coins).toBe(300);
  await expect(page.locator('.withdraw-balance').first()).toHaveText('300 credits');
  await expect(page.locator('.notice-ok')).toHaveText('200 SCR arrived in your wallet. 200 credits left the game for it.');
  await page.getByRole('button', { name: 'Withdraw more' }).click();
  await expect(amount).toHaveValue('');
  // That button only opens the form again. It must never send one by itself.
  await page.waitForTimeout(2000);
  await expect(submit).toBeDisabled();
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect((await serverPilot(page)).coins).toBe(300);
});

test('a withdrawal that was finished in another window takes no new credits', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await addOldWithdrawals(page, [200]);
  await giveCredits(page, 500);
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByText('WITHDRAWAL TO FINISH')).toBeVisible();
  await finishWithdrawalsElsewhere(page);
  await page.getByRole('button', { name: 'Finish withdrawal' }).click();
  await expect(page.getByText('This withdrawal is finished already. No credits were taken.')).toBeVisible();
  expect(wallet.count('eth_sendTransaction')).toBe(0);
  expect((await serverPilot(page)).coins).toBe(500);
});

test('old withdrawals say when their credits left, and are finished one after the other', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await addOldWithdrawals(page, [1000, 198, 100]);
  await giveCredits(page, 2400);

  await page.getByRole('button', { name: 'Withdraw' }).click();
  const box = page.locator('.withdraw-box');
  const finish = page.getByRole('button', { name: 'Finish withdrawal' });
  await expect(box).toContainText('3 WITHDRAWALS TO FINISH');
  await expect(box).toContainText('You get 1,000 SCR now and pay only the network fee.');
  await expect(box).toContainText('The 1,000 credits for it left the game on 12 August 2026, so your credits stay the same.');
  await finish.click();
  await expect(box).toContainText('1,000 SCR arrived in your wallet. Your credits stay the same: these 1,000 left the game on 12 August 2026.');
  await expect(box).toContainText('2 more are waiting, the next one with 198 SCR.');
  await finish.click();
  await expect(box).toContainText('198 SCR arrived in your wallet.');
  await expect(box).toContainText('One more is waiting, with 100 SCR.');
  await finish.click();
  await expect(box).toContainText('these 100 left the game on 10 August 2026');
  await expect(page.getByRole('button', { name: 'Copy address' })).toBeVisible();
  await expect(finish).toBeHidden();
  expect(wallet.count('eth_sendTransaction')).toBe(3);
  await expect(page.locator('.withdraw-balance').first()).toHaveText('2,400 credits');
  expect((await serverPilot(page)).coins).toBe(2400);
});

test('an old withdrawal can be finished with a server that does not say yet how many wait', async ({ page }) => {
  await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await addOldWithdrawals(page, [1000, 198]);
  await page.route(`${API}/api/rewards/open`, async (route) => {
    const answer = await route.fetch();
    const { claim, ...rest } = await answer.json();
    await route.fulfill({ response: answer, json: { ...rest, claim: claim && { amount: claim.amount, status: claim.status, createdAt: claim.createdAt } } });
  });

  await page.getByRole('button', { name: 'Withdraw' }).click();
  const box = page.locator('.withdraw-box');
  await expect(box).toContainText('WITHDRAWAL TO FINISH');
  await expect(box).toContainText('You get 1,000 SCR now');
  await page.getByRole('button', { name: 'Finish withdrawal' }).click();
  await expect(box).toContainText('1,000 SCR arrived in your wallet.');
  await expect(box).toContainText('One more is waiting, with 198 SCR.');
  await expect(page.getByRole('button', { name: 'Finish withdrawal' })).toBeEnabled();
});

test('the first withdrawal of a new pilot waits for the admin', async ({ page }) => {
  await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await giveCredits(page, 500);
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('spinbutton').fill('200');
  await page.locator('.withdraw-btn').click();
  await expect(page.getByText(/200 credits is waiting for approval/)).toBeVisible();
});

for (const [app, refusal] of [['the MetaMask extension', 4100], ['the MetaMask app', -32602]] as const) {
  test(`a new player with ${app} gets the network with the first withdrawal`, async ({ page }) => {
    const wallet = await installWallet(page, { knowsNetwork: false, refusal });
    await openGame(page);
    await goOnline(page);
    await connectWallet(page);
    await expect(page.getByText('LINKED PILOT')).toBeVisible();
    expect(wallet.count('wallet_addEthereumChain')).toBe(0); // linking is only a signature
    expect(wallet.count('personal_sign')).toBe(1);

    await agePilot(page);
    await giveCredits(page, 500);
    await page.getByRole('button', { name: 'Withdraw' }).click();
    await page.getByRole('spinbutton').fill('200');
    await page.locator('.withdraw-btn').click();
    await expect(page.locator('.notice-ok')).toBeVisible();
    expect(wallet.count('wallet_addEthereumChain')).toBe(1);
    expect(wallet.count('eth_sendTransaction')).toBe(2);
    expect((await serverPilot(page)).coins).toBe(300);
  });
}

test('a wallet on another network is asked to change it', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await giveCredits(page, 500);
  wallet.changeNetwork();
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('spinbutton').fill('200');
  await page.locator('.withdraw-btn').click();
  await expect(page.locator('.notice-ok')).toBeVisible();
  expect(wallet.count('wallet_switchEthereumChain')).toBeGreaterThanOrEqual(1);
  expect(wallet.count('eth_sendTransaction')).toBe(1);
});

test('a cancelled transaction does not take the credits twice', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await giveCredits(page, 500);

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('spinbutton').fill('200');
  wallet.refuse('eth_sendTransaction');
  await page.locator('.withdraw-btn').click();
  await expect(page.locator('.notice-error')).toContainText('You cancelled the transaction');
  expect((await serverPilot(page)).coins).toBe(300);

  // Coming back later finds the unfinished withdrawal.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByText('The 200 credits for it left the game earlier today')).toBeVisible();
  wallet.refuse('');
  await page.getByRole('button', { name: 'Finish withdrawal' }).click();
  await expect(page.locator('.notice-ok')).toBeVisible();
  expect((await serverPilot(page)).coins).toBe(300);
});

test('without a working token contract nothing is sent and no credits are taken', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await giveCredits(page, 500);
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('spinbutton').fill('200');

  const message = 'Withdrawals are not available right now. Your credits stay with your pilot.';
  await page.route(`${API}/api/rewards/sign`, (route) => route.fulfill({ status: 503, json: { success: false, message } }));
  await page.locator('.withdraw-btn').click();
  await expect(page.locator('.notice-error')).toHaveText(message);
  await expect(page.locator('.withdraw-balance').first()).toHaveText('500 credits');
  await expect(page.getByRole('spinbutton')).toHaveValue('200');
  await page.unroute(`${API}/api/rewards/sign`);

  // The server already uses a new contract, and this page still knows the old one.
  await page.route(`${API}/api/rewards/sign`, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), contract: wallet.other } });
  });
  await page.locator('.withdraw-btn').click();
  await expect(page.locator('.notice-error')).toContainText('Reload the page');
  expect(wallet.count('eth_sendTransaction')).toBe(0);
  await page.unroute(`${API}/api/rewards/sign`);
  await page.reload();
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('button', { name: 'Finish withdrawal' }).click();
  await expect(page.locator('.notice-ok')).toBeVisible();
  expect((await serverPilot(page)).coins).toBe(300);
});

test('refusing to sign leaves the pilot alone, and can be repeated', async ({ page }) => {
  const wallet = await installWallet(page);
  wallet.refuse('personal_sign');
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect.poll(() => wallet.count('personal_sign')).toBe(1);
  await expect(page.locator('.player-id-panel').getByText(/^PILOT/)).toBeVisible();

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByText('You did not sign the link request.')).toBeVisible();
  wallet.refuse('');
  await page.getByRole('button', { name: 'Sign and link' }).click();
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
});

test('a large withdrawal waits for the admin, and gives the credits back if refused', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await agePilot(page);
  await giveCredits(page, 5000);
  const { username } = await serverPilot(page);
  const moderate = async (status: string) => {
    const headers = await adminHeaders(page.request);
    const { claims } = await (await page.request.get(`${API}/api/admin/claims?status=pending`, { headers })).json();
    const claim = claims.find((item: { username: string }) => item.username === username);
    expect(claim.signed).toBe(false);
    expect((await page.request.post(`${API}/api/admin/claims/${claim.id}/moderate`, { data: { status }, headers })).ok()).toBe(true);
  };
  const ask = async () => {
    await page.getByRole('spinbutton').fill('3000');
    await page.locator('.withdraw-btn').click();
    await expect(page.getByText(/3,000 credits is waiting for approval/)).toBeVisible();
    await expect(page.locator('.withdraw-balance').first()).toHaveText('2,000 credits');
  };

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await ask();
  await moderate('rejected');
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText(/was not approved/)).toBeVisible();
  await expect(page.locator('.withdraw-balance').first()).toHaveText('5,000 credits');

  await ask();
  expect(wallet.count('eth_sendTransaction')).toBe(0);
  await moderate('approved');
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('button', { name: 'Finish withdrawal' }).click();
  await expect(page.locator('.notice-ok')).toBeVisible();
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect((await serverPilot(page)).coins).toBe(2000);
});

test('the wallet is left alone when the game shows another screen', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  const asked = wallet.count('eth_accounts');
  for (const screen of ['Hangar', 'Upgrades']) {
    await page.getByRole('button', { name: screen }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200); // the wallet takes 60 ms to answer
  }
  expect(wallet.count('eth_accounts')).toBe(asked);
});

test('right after loading, the game waits for a slow wallet', async ({ page }) => {
  const wallet = await installWallet(page, { answerTime: 250 });
  wallet.refuse('personal_sign');
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect.poll(() => wallet.count('personal_sign')).toBe(1);

  // Connected but not linked, so the next visit asks again.
  wallet.refuse('');
  await page.reload();
  await expect(page.getByText('LINKED PILOT')).toBeVisible();

  // The account of the last visit shows before the wallet has answered.
  await page.reload();
  await page.getByRole('button', { name: 'Disconnect wallet' }).click();
  await expect(page.getByRole('button', { name: 'Link wallet' })).toBeVisible();
});

test('another account in the wallet does not take the pilot without asking', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  const owner = async () => (await serverPilot(page)).walletAddress;

  await wallet.switchAccount();
  const question = page.getByRole('dialog', { name: 'Another wallet' });
  await expect(question).toBeVisible();
  expect(wallet.count('personal_sign')).toBe(1);
  await question.getByRole('button', { name: 'Keep the old one' }).click();
  await expect(question).toBeHidden();
  await expect(page.getByRole('button', { name: 'Link wallet' })).toBeVisible();
  expect(await owner()).toBe(wallet.address);

  // The same question when the player links with the other account.
  await connectWallet(page);
  await expect(question).toBeVisible();
  wallet.refuse('personal_sign');
  await question.getByRole('button', { name: 'Use the new one' }).click();
  await expect(question.getByText('You did not sign the link request.')).toBeVisible();
  wallet.refuse('');
  await question.getByRole('button', { name: 'Use the new one' }).click();
  await expect(question).toBeHidden();
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  expect(await owner()).toBe(wallet.other);
});

test('disconnecting inside the wallet shows in the game, and the pilot can link again', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await wallet.disconnect();
  await expect(page.getByRole('button', { name: 'Link wallet' })).toBeVisible();
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  expect(wallet.count('personal_sign')).toBe(1);
});

test('a second wallet in the browser does not hide MetaMask', async ({ page }) => {
  const wallet = await installWallet(page, { behindAnother: true });
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  expect((await serverPilot(page)).walletAddress).toBe(wallet.address);
  await page.reload();
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
});

test('a second wallet that never answers does not block MetaMask', async ({ page }) => {
  await installWallet(page, { behindAnother: 'silent' });
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Disconnect wallet' }).click();
  await expect(page.getByRole('button', { name: 'Link wallet' })).toBeVisible();
});

/** Both say that they are a Mac, and both feel several fingers. Only a finger as the main pointer tells them apart. */
for (const [device, hasTouch, way] of [
  ['an iPad', true, 'Open in MetaMask'],
  ['a MacBook with a touch screen', false, 'Install MetaMask'],
] as const) test.describe(`on ${device}`, () => {
  test.use({ hasTouch, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15' });

  test(`a player without a wallet reads "${way}"`, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }));
    await openGame(page);
    await connectWallet(page);
    await expect(page.getByRole('link', { name: way })).toBeVisible();
  });
});

test.describe('in the browser of a wallet app', () => {
  const { userAgent, viewport, hasTouch, isMobile } = devices['Pixel 7'];
  test.use({ userAgent, viewport, hasTouch, isMobile });
  /** Every one of these shows a window of the wallet. */
  const prompts = (wallet: Awaited<ReturnType<typeof installWallet>>) =>
    ['wallet_requestPermissions', 'eth_requestAccounts', 'personal_sign'].map(wallet.count).reduce((sum, n) => sum + n);

  test('one tap links the wallet, and the next visit finds it again', async ({ page }) => {
    const wallet = await installWallet(page, { late: true });
    await openGame(page);
    await goOnline(page);
    await page.waitForTimeout(1500);
    expect(prompts(wallet)).toBe(0); // MetaMask forbids asking without a tap

    await page.getByRole('button', { name: 'Link wallet' }).tap();
    await expect(page.getByText('LINKED PILOT')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    const asked = prompts(wallet);
    await page.reload();
    await expect(page.getByText('LINKED PILOT')).toBeVisible();
    expect(prompts(wallet)).toBe(asked);

    await page.getByRole('button', { name: 'Disconnect wallet' }).tap();
    await expect(page.getByRole('button', { name: 'Link wallet' })).toBeVisible();
    await page.reload();
    await goOnline(page);
    await page.waitForTimeout(1500);
    await expect(page.getByRole('button', { name: 'Link wallet' })).toBeVisible();
    expect(prompts(wallet)).toBe(asked);
  });

  test('saying no leaves a way to try again', async ({ page }) => {
    const wallet = await installWallet(page);
    wallet.refuse('wallet_requestPermissions');
    await openGame(page);
    await goOnline(page);
    await page.getByRole('button', { name: 'Link wallet' }).tap();
    await expect(page.getByText(/You declined the connection request/)).toBeVisible();
    wallet.refuse('wallet_requestPermissions', -32002);
    await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).tap();
    await expect(page.getByText(/already has an open request/)).toBeVisible();
    wallet.refuse('');
    await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).tap();
    await expect(page.getByText('LINKED PILOT')).toBeVisible();
  });

  test('the wallet does not interrupt a run', async ({ page }) => {
    const wallet = await installWallet(page);
    await openGame(page);
    await goOnline(page);
    await page.getByRole('button', { name: 'Link wallet' }).tap();
    await expect(page.getByText('LINKED PILOT')).toBeVisible();
    await startQuietRun(page);
    await wallet.switchAccount();
    await page.waitForTimeout(800);
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await state(page, (s) => s.gameState)).toBe('PLAYING');
    expect(wallet.count('personal_sign')).toBe(1);
  });
});