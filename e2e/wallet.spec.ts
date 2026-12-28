import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { E2E_ADMIN_PASSWORD, E2E_CHAIN_PORT } from '../scripts/test-env.mjs';
import { API, goOnline, openGame, serverPilot, state } from './helpers';

/** Puts a small wallet into the page. It signs with a real key and records what it was asked to do. */
async function installWallet(page: Page) {
  const account = privateKeyToAccount(generatePrivateKey());
  const requests: { method: string; params: unknown[] }[] = [];
  let refuse = '';
  let approved = false;

  await page.exposeFunction('walletRequest', async (method: string, params: unknown[]) => {
    requests.push({ method, params });
    if (method === refuse) return { error: { code: 4001, message: 'User rejected the request.' } };
    if (method === 'eth_requestAccounts') approved = true;
    // A real wallet lists no accounts until the player has approved the site.
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: approved ? [account.address] : [] };
    if (method === 'eth_chainId') return { result: '0x22' };
    if (method === 'personal_sign') return { result: await account.signMessage({ message: { raw: params[0] as `0x${string}` } }) };
    if (method === 'eth_sendTransaction') return { result: `0x${'ab'.repeat(32)}` };
    if (method === 'wallet_requestPermissions') return { result: [{ parentCapability: 'eth_accounts' }] };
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
    refuse: (method: string) => {
      refuse = method;
    },
  };
}

async function connectWallet(page: Page) {
  await page.getByRole('button', { name: 'Link wallet' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).click();
}

async function giveCredits(page: Page, coins: number) {
  const { id } = await serverPilot(page);
  const { token } = await (await page.request.post(`${API}/api/admin/login`, { data: { password: E2E_ADMIN_PASSWORD } })).json();
  await page.request.patch(`${API}/api/admin/users/${id}`, { data: { coins }, headers: { Authorization: `Bearer ${token}` } });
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

  await giveCredits(page, 500);
  await page.reload();
  await goOnline(page);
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

test('a cancelled transaction does not take the credits twice', async ({ page }) => {
  const wallet = await installWallet(page);
  await openGame(page);
  await goOnline(page);
  await connectWallet(page);
  await expect(page.getByText('LINKED PILOT')).toBeVisible();
  await giveCredits(page, 500);
  await page.reload();
  await goOnline(page);

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('spinbutton').fill('200');
  wallet.refuse('eth_sendTransaction');
  await page.locator('.withdraw-btn').click();
  await expect(page.locator('.notice-error')).toContainText('You cancelled the transaction');
  expect((await serverPilot(page)).coins).toBe(300);

  wallet.refuse('');
  await page.locator('.withdraw-btn').click();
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
