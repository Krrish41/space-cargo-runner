import type { Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { E2E_CHAIN_PORT } from '../scripts/test-env.mjs';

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
export async function installWallet(page: Page, { knowsNetwork = true, refusal = 4100, late = false, behindAnother = false as boolean | 'silent', answerTime = 60 } = {}) {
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
    /** What this wallet holds, and whether its payments get into a block. */
    hold: (purse: { scr?: number; scai?: number; mined?: boolean }) =>
      fetch(`http://127.0.0.1:${E2E_CHAIN_PORT}`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'test_wallet', params: [account.address, purse] }) }),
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

export async function connectWallet(page: Page) {
  await page.getByRole('button', { name: 'Link wallet' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'MetaMask' }).click();
}
