import { create } from 'zustand';
import { storage } from '../lib/storage';

/**
 * The small part of the wallet feature that the main bundle needs. The wallet
 * libraries themselves (wagmi, viem, framer-motion) load only once `wanted` is true.
 */
interface WalletState {
  wanted: boolean;
  modalOpen: boolean;
  /** Address of the connected wallet, whether or not it is linked to the pilot yet. */
  address: string | null;
  linking: boolean;
  linkError: string | null;
  openModal: () => void;
  closeModal: () => void;
  disconnect: () => void;
  retryLink: () => void;
}

function wasConnectedBefore(): boolean {
  const saved = storage.getJson<{ state?: { current?: string | null } }>('wagmi.store');
  return Boolean(saved?.state?.current);
}

/**
 * MetaMask on Android adds itself to the page late. The wallet code looks for the connection
 * of the last visit only once, so it must not start before the wallet is there.
 */
export function walletOfLastVisit(): Promise<void> {
  if ('ethereum' in window || !wasConnectedBefore()) return Promise.resolve();
  return new Promise((resolve) => {
    window.addEventListener('ethereum#initialized', () => resolve(), { once: true });
    setTimeout(resolve, 3000);
  });
}

export const useWallet = create<WalletState>((set) => ({
  wanted: wasConnectedBefore(),
  modalOpen: false,
  address: null,
  linking: false,
  linkError: null,
  openModal: () => set({ wanted: true, modalOpen: true }),
  closeModal: () => set({ modalOpen: false }),
  // Replaced by WalletLayer once the wallet code has loaded.
  disconnect: () => undefined,
  retryLink: () => undefined,
}));
