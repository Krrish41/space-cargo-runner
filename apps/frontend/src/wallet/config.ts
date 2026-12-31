import { QueryClient } from '@tanstack/react-query';
import { defineChain } from 'viem';
import { createConfig, http, injected } from 'wagmi';
import { reconnect } from 'wagmi/actions';

/** With the names from the public list of networks (chainid.network). MetaMask warns about others. */
export const secureChain = defineChain({
  id: 34,
  name: 'SecureChain Mainnet',
  nativeCurrency: { name: 'SecureChain', symbol: 'SCAI', decimals: 18 },
  rpcUrls: { default: { http: ['https://mainnet-rpc.scai.network'] } },
  blockExplorers: { default: { name: 'SecureChain Explorer', url: 'https://explorer.securechain.ai' } },
});

export const wagmiConfig = createConfig({
  chains: [secureChain],
  connectors: [injected(), injected({ target: 'metaMask' }), injected({ target: 'rainbow' })],
  transports: { [secureChain.id]: http() },
});

export const queryClient = new QueryClient();

const PATIENCE_MS = 5000;
let restoring: Promise<unknown> | undefined;

/**
 * Finds the connection of the last visit, once. Until that is done, wagmi already names the account, but
 * has no wallet to go with it. WagmiProvider would look again at every change of the screen, and could
 * bring back an account that the player has just left.
 *
 * It asks every wallet in the browser, one after the other, and one that hangs would hold up all the
 * others. So nobody waits longer than a few seconds.
 */
export function restoreConnection() {
  restoring ??= Promise.race([reconnect(wagmiConfig), new Promise((done) => setTimeout(done, PATIENCE_MS))]);
  return restoring;
}
