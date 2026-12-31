import { getConnection, switchChain } from 'wagmi/actions';
import type { Address, Hex } from 'viem';
import { restoreConnection, secureChain, wagmiConfig } from './config';

type Provider = { request(call: { method: string; params: unknown[] }): Promise<unknown> };

/** Whether this error, or one that caused it, has this code. Wallet errors arrive wrapped several times. */
function hasCode(error: unknown, code: number): boolean {
  for (let step = error as { code?: unknown; cause?: unknown } | undefined; step; step = step.cause as typeof step) {
    if (step.code === code) return true;
  }
  return false;
}

/** What to tell the player. Wallet errors are pages long, so only the first line is shown. */
export function explain(error: unknown, saidNo: string): string {
  const { shortMessage, message } = (error ?? {}) as { shortMessage?: string; message?: string };
  const text = shortMessage || message || 'The wallet did not answer.';
  if (hasCode(error, 4001) || /user (rejected|denied)/i.test(text)) return saidNo;
  if (hasCode(error, -32002) || /already (processing|pending)/i.test(text)) return 'Your wallet already has an open request. Open the wallet and answer it. If you see none, restart the wallet.';
  return text.split('\n')[0];
}

/** Asks the wallet to change to the game's network, and to add it if it is missing. */
async function toGameNetwork(): Promise<void> {
  const { connector } = getConnection(wagmiConfig);
  if (connector && (await connector.getChainId()) !== secureChain.id) await switchChain(wagmiConfig, { chainId: secureChain.id });
}

/**
 * Runs a request to the wallet. If the wallet refuses it, asks for the account again and repeats it once.
 *
 * MetaMask shares an account only for the networks it knows at that moment. After a site has added
 * one, MetaMask turns down everything the account should do on it, without showing anything, until
 * the site has asked again. The extension answers with code 4100, the phone app with -32602.
 */
export async function withAccess<T>(request: () => Promise<T>): Promise<T> {
  await restoreConnection();
  try {
    return await request();
  } catch (error) {
    const { connector } = getConnection(wagmiConfig);
    if (!connector || !(hasCode(error, 4100) || hasCode(error, -32602))) throw error;
    const provider = (await connector.getProvider()) as Provider;
    await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    return request();
  }
}

/**
 * Sends a transaction on the game's network. Not with viem: when a wallet refuses, viem tries a second
 * method and reports only the answer to that one, so withAccess could not see the reason.
 */
export function sendTransaction(to: Address, data: Hex): Promise<Hex> {
  return withAccess(async () => {
    await toGameNetwork();
    const { connector, address } = getConnection(wagmiConfig);
    if (!connector) throw new Error('No wallet is connected.');
    const provider = (await connector.getProvider()) as Provider;
    return provider.request({ method: 'eth_sendTransaction', params: [{ from: address, to, data }] }) as Promise<Hex>;
  });
}
