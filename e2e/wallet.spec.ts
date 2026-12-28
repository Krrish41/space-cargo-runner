import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { E2E_CHAIN_PORT } from '../scripts/test-env.mjs';
import { adminHeaders, agePilot, API, giveCredits, goOnline, openGame, serverPilot, state } from './helpers';

/**
 * Puts a small wallet into the page. It signs with a real key and records what it was asked to do.
 * With `knowsNetwork: false` it behaves like MetaMask 13 for a new player: the network has to be
 * added, and signing on it is refused until the site asks for the account a second time.
 */
async function installWallet(page: Page, { knowsNetwork = true } = {}) {
  const account = privateKeyToAccount(generatePrivateKey());
  const requests: { method: string; params: unknown[] }[] = [];
  let refuse = '';
  let approved = false;
  let network = knowsNetwork ? '0x22' : '0x1';
  let mayUseNetwork = knowsNetwork;

  await page.exposeFunction('walletRequest', async (method: string, params: unknown[]) => {
    requests.push({ method, params });
    if (method === refuse) return { error: { code: 4001, message: 'User rejected the request.' } };
    if (method === 'eth_requestAccounts') approved = true;
    // A real wallet lists no accounts until the player has approved the site.
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: approved ? [account.address] : [] };
    if (method === 'eth_chainId') return { result: network };
    if (method === 'wallet_switchEthereumChain') return network === '0x22' ? { result: null } : { error: { code: 4902, message: 'Unrecognized chain ID' } };
    if (method === 'wallet_addEthereumChain') {
      network = '0x22';
      return { result: null };
    }
    if (/personal_sign|eth_sendTransaction/.test(method) && !mayUseNetwork) return { error: { code: 4100, message: 'The requested account and/or method has not been authorized by the user.' } };
    if (method === 'personal_sign') return { result: await account.signMessage({ message: { raw: params[0] as `0x${string}` } }) };
    if (method === 'wallet_requestPermissions') {
      mayUseNetwork = network === '0x22';
      return { result: [{ parentCapability: 'eth_accounts' }] };
    }
    const reply = await fetch(`http://127.0.0.1:${E2E_CHAIN_PORT}`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return reply.json();
  });
  await page.addInitScript(() => {
    const ask = Reflect.get(window, 'walletRequest') as (method: string, params: unknown[]) => Promise<{ result?: unknown; error?: { code: number; message: string } }>;
    Object.assign(window, {
      ethereum: {
        isMetaMask: true,
        on: () => undefined,
        removeListener: () => undefined,
        request: async ({ method, params }: { method: string; params?: unknown[] }) => {
          const { result, error } = await ask(method, params ?? []);
          if (error) throw Object.assign(new Error(error.message), { code: error.code });
          return result;
        },
      },
    });
  });
  // Balance and receipts are read from the public node; answer from the fake chain.
  await page.route('https://mainnet-rpc.scai.network/**', async (route) => {
    const reply = await fetch(`http://127.0.0.1:${E2E_CHAIN_PORT}`, { method: 'POST', body: route.request().postData() ?? '' });
    await route.fulfill({ json: await reply.json(), headers: { 'access-control-allow-origin': '*' } });
  });
  return {
    address: account.address,
    count: (method: string) => requests.filter((request) => request.method === method).length,
    changeNetwork: () => {
      network = '0x1';
    },
    refuse: (method: string) => {
      refuse = method;
    },
  };
}

async function connectWallet(page: Page) {
  await page.getByRole('button', { name: 'Link wallet' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).click();
}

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
  await expect(page.locator('.notice-ok')).toBeVisible();
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect((await serverPilot(page)).coins).toBe(300);
  await expect(page.locator('.credit-balance')).toContainText('300');
});

test('a new player whose wallet does not know the network yet can link it', async ({ page }) => {
  const wallet = await installWallet(page, { knowsNetwork: false });
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  expect(wallet.count('wallet_addEthereumChain')).toBe(1);
  expect(wallet.count('personal_sign')).toBe(2);

  // The first withdrawal of a new pilot is looked at by the admin.
  await giveCredits(page, 500);
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('spinbutton').fill('200');
  await page.locator('.withdraw-btn').click();
  await expect(page.getByText(/200 credits is waiting for approval/)).toBeVisible();
});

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
  await expect(page.getByText('Your withdrawal of 200 credits is ready')).toBeVisible();
  wallet.refuse('');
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
  await expect(page.getByText('GUEST PILOT')).toBeVisible();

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
    await expect(page.getByText(/3000 credits is waiting for approval/)).toBeVisible();
    await expect(page.locator('.credit-balance')).toContainText('2000');
  };

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await ask();
  await moderate('rejected');
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText(/was not approved/)).toBeVisible();
  await expect(page.locator('.credit-balance')).toContainText('5000');

  await ask();
  expect(wallet.count('eth_sendTransaction')).toBe(0);
  await moderate('approved');
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('button', { name: 'Finish withdrawal' }).click();
  await expect(page.locator('.notice-ok')).toBeVisible();
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect((await serverPilot(page)).coins).toBe(2000);
});
