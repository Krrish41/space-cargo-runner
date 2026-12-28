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

const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

function wasConnectedBefore(): boolean {
  const saved = storage.getJson<{ state?: { current?: string | null } }>('wagmi.store');
  return Boolean(saved?.state?.current);
}

/** Inside a wallet app's own browser the wallet is already there, so link it straight away. */
const insideWalletApp = isMobile && 'ethereum' in window;

export const useWallet = create<WalletState>((set) => ({
  wanted: insideWalletApp || wasConnectedBefore(),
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
