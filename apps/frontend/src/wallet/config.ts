import { QueryClient } from '@tanstack/react-query';
import { defineChain } from 'viem';
import { createConfig, http, injected } from 'wagmi';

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
