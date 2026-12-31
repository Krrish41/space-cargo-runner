import { devices, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CONTRACT_ADDRESS } from '../apps/frontend/src/contracts/SpaceCargoToken';
import { E2E_CHAIN_PORT } from '../scripts/test-env.mjs';
import { adminHeaders, agePilot, API, giveCredits, goOnline, openGame, serverPilot, startQuietRun, state, test } from './helpers';

/**
 * Puts a small wallet with two accounts into the page. It signs with real keys and records what it
 * was asked to do. Like a real one, it remembers over a reload that the player has approved the site.
 * With `knowsNetwork: false` it behaves like MetaMask for a new player: the network has to be added,
 * and everything on it is refused with the code `refusal` until the site asks for the account again.
 * With `late` it appears after the page has started, like MetaMask on Android. With
 * `behindAnother` a second wallet is installed, so MetaMask can only be found by its announcement.
 * The other one refuses everything, or with `silent` never answers.
 * `answerTime` is how many milliseconds it needs for each answer.
 */
async function installWallet(page: Page, { knowsNetwork = true, refusal = 4100, late = false, behindAnother = false as boolean | 'silent', answerTime = 60 } = {}) {
  const accounts = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())];
  let account = accounts[0];
  const requests: { method: string; params: unknown[] }[] = [];
  let refuse = '';
  let refuseWith = 4001;
  let approved = false;
  let network = knowsNetwork ? '0x22' : '0x1';
  let mayUseNetwork = knowsNetwork;
  const emit = (event: string, value: unknown) => page.evaluate(([name, data]) => Reflect.get(window, 'walletEvent')(name, data), [event, value] as const);

  await page.exposeFunction('walletRequest', async (method: string, params: unknown[]) => {
    requests.push({ method, params });
    if (method === refuse) return { error: { code: refuseWith, message: refuseWith === 4001 ? 'User rejected the request.' : 'Try again later.' } };
    if (method === 'eth_requestAccounts') approved = true;
    // A real wallet lists no accounts until the player has approved the site.
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: approved ? [account.address] : [] };
    if (method === 'eth_chainId') return { result: network };
    if (method === 'wallet_switchEthereumChain') return network === '0x22' ? { result: null } : { error: { code: 4902, message: 'Unrecognized chain ID' } };
    if (method === 'wallet_addEthereumChain') {
      network = '0x22';
      return { result: null };
    }
    if (/personal_sign|eth_sendTransaction/.test(method) && network === '0x22' && !mayUseNetwork) return { error: { code: refusal, message: 'Invalid parameters: must provide an Ethereum address.' } };
    if (method === 'personal_sign') return { result: await account.signMessage({ message: { raw: params[0] as `0x${string}` } }) };
    if (method === 'wallet_requestPermissions') {
      approved = true;
      mayUseNetwork = network === '0x22';
      return { result: [{ parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [account.address] }] }] };
    }
    if (method === 'wallet_revokePermissions') {
      approved = false;
      return { result: null };
    }
    const reply = await fetch(`http://127.0.0.1:${E2E_CHAIN_PORT}`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return reply.json();
  });
  await page.addInitScript(([comesLate, hidden, wait]) => {
    const ask = Reflect.get(window, 'walletRequest') as (method: string, params: unknown[]) => Promise<{ result?: unknown; error?: { code: number; message: string } }>;
    const listeners = new Map<string, Set<(data: unknown) => void>>();
    const provider = {
      isMetaMask: true,
      on: (name: string, listener: (data: unknown) => void) => listeners.set(name, (listeners.get(name) ?? new Set()).add(listener)),
      removeListener: (name: string, listener: (data: unknown) => void) => listeners.get(name)?.delete(listener),
      request: async ({ method, params }: { method: string; params?: unknown[] }) => {
        await new Promise((answer) => setTimeout(answer, wait)); // no real wallet answers at once
        const { result, error } = await ask(method, params ?? []);
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        return result;
      },
    };
    const answer = () => (hidden === 'silent' ? new Promise(() => undefined) : Promise.reject(new Error('This is the other wallet')));
    const other = { ...provider, isMetaMask: false, request: answer };
    const announce = () => {
      for (const [name, rdns, wallet] of [['Other', 'com.example.other', other], ['MetaMask', 'io.metamask', provider]] as const) {
        const info = { uuid: `350670db-19fa-4704-a166-${rdns}`, name, rdns, icon: 'data:image/svg+xml,' };
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider: wallet }) }));
      }
    };
    const appear = () => {
      Object.assign(window, { ethereum: hidden ? other : provider });
      window.dispatchEvent(new Event('ethereum#initialized'));
      if (!hidden) return;
      window.addEventListener('eip6963:requestProvider', announce);
      announce();
    };
    Object.assign(window, { walletEvent: (name: string, data: unknown) => listeners.get(name)?.forEach((listener) => listener(data)) });
    if (comesLate) setTimeout(appear, 700);
    else appear();
  }, [late, behindAnother, answerTime] as const);
  // Balance and receipts are read from the public node; answer from the fake chain.
  await page.route('https://mainnet-rpc.scai.network/**', async (route) => {
    const reply = await fetch(`http://127.0.0.1:${E2E_CHAIN_PORT}`, { method: 'POST', body: route.request().postData() ?? '' });
    await route.fulfill({ json: await reply.json(), headers: { 'access-control-allow-origin': '*' } });
  });
  return {
    address: account.address,
    other: accounts[1].address,
    count: (method: string) => requests.filter((request) => request.method === method).length,
    /** The player picks the other account in the wallet, which tells the page. */
    switchAccount: async () => {
      account = accounts[1 - accounts.indexOf(account)];
      await emit('accountsChanged', [account.address]);
    },
    /** The player disconnects the site inside the wallet. */
    disconnect: async () => {
      approved = false;
      await emit('accountsChanged', []);
    },
    changeNetwork: () => {
      network = '0x1';
    },
    refuse: (method: string, code = 4001) => {
      refuse = method;
      refuseWith = code;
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
  await expect(page.locator('.notice-ok')).toContainText(CONTRACT_ADDRESS); // MetaMask lists a token only after it was imported
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.locator('.notice-ok').evaluate((notice) => notice.scrollWidth - notice.clientWidth)).toBeLessThanOrEqual(0);
  expect(wallet.count('eth_sendTransaction')).toBe(1);
  expect((await serverPilot(page)).coins).toBe(300);
  await expect(page.locator('.credit-balance')).toContainText('300');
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
  await expect(page.getByText('Your withdrawal of 200 credits is ready')).toBeVisible();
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
  await expect(page.locator('.credit-balance')).toContainText('500');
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