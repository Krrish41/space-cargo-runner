import { getConnection, switchChain } from 'wagmi/actions';
import { secureChain, wagmiConfig } from './config';

/** Whether this error, or one that caused it, has this code. Wallet errors arrive wrapped several times. */
export function hasCode(error: unknown, code: number): boolean {
  for (let step = error as { code?: unknown; cause?: unknown } | undefined; step; step = step.cause as typeof step) {
    if (step.code === code) return true;
  }
  return false;
}

/** Asks the wallet to change to the game's network, and to add it if it is missing. */
export async function toGameNetwork(): Promise<void> {
  const { connector } = getConnection(wagmiConfig);
  if (connector && (await connector.getChainId()) !== secureChain.id) await switchChain(wagmiConfig, { chainId: secureChain.id });
}

/**
 * Runs a request to the wallet. If the wallet refuses it, asks for the account again and repeats it once.
 *
 * MetaMask shares an account only for the networks it knows at that moment. New players
 * add the game's network right after that, and MetaMask then turns down every signature
 * on it with code 4100, without showing anything, until the site has asked again.
 */
export async function withAccess<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    const { connector } = getConnection(wagmiConfig);
    if (!connector || !hasCode(error, 4100)) throw error;
    const provider = (await connector.getProvider()) as { request(call: { method: string; params: unknown[] }): Promise<unknown> };
    await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    return request();
  }
}
