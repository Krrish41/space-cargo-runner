import { useCallback, useEffect, useRef } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useConnection, useDisconnect, useSignMessage, WagmiContext } from 'wagmi';
import { linkWallet } from '../lib/session';
import { useStore } from '../store/useStore';
import { withAccess } from './access';
import { sameAddress } from './address';
import { queryClient, restoreConnection, wagmiConfig } from './config';
import ProvenanceWalletModal from './ProvenanceWalletModal';
import { useWallet } from './walletStore';

/** Loaded on demand, the first time the player asks for a wallet or comes back with one connected. */
export default function WalletLayer() {
  const modalOpen = useWallet((state) => state.modalOpen);
  const closeModal = useWallet((state) => state.closeModal);

  useEffect(() => void restoreConnection(), []);

  return (
    <WagmiContext.Provider value={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <WalletLink />
        <ProvenanceWalletModal isOpen={modalOpen} onClose={closeModal} />
      </QueryClientProvider>
    </WagmiContext.Provider>
  );
}

/** Keeps the wallet store in step with wagmi, and links a newly connected wallet to the pilot. */
function WalletLink() {
  const { address } = useConnection();
  const { mutateAsync: signMessage } = useSignMessage();
  const { mutate: disconnect } = useDisconnect();
  const online = useStore((state) => state.connection === 'online');
  const inRun = useStore((state) => state.gameState === 'PLAYING' || state.gameState === 'PAUSED');
  const linkedAddress = useStore((state) => state.user.walletAddress);
  const askedFor = useRef<string | null>(null);

  const link = useCallback(async () => {
    if (!address) return;
    useWallet.setState({ linking: true, linkError: null });
    const linkError = await linkWallet(address, (message) => withAccess(() => signMessage({ message })));
    useWallet.setState({ linking: false, linkError });
  }, [address, signMessage]);

  useEffect(() => {
    useWallet.setState({
      address: address ?? null,
      retryLink: () => void link(),
      disconnect: () => {
        askedFor.current = null;
        useWallet.setState({ linkError: null });
        // Right after loading, the wallet may still be answering.
        void restoreConnection().then(() => disconnect());
      },
    });
  }, [address, disconnect, link]);

  // The player can pick the same wallet again later, and is then asked again.
  useEffect(() => {
    if (!address) askedFor.current = null;
  }, [address]);

  // Ask once per wallet, and never during a run: the ship would fly on behind the wallet's window.
  // A pilot who says no can use the button in the withdraw screen.
  useEffect(() => {
    if (!address || !online || inRun || askedFor.current === address || sameAddress(address, linkedAddress)) return;
    askedFor.current = address;
    // This wallet would take the place of the linked one, so the dialog asks first.
    if (linkedAddress) useWallet.getState().openModal();
    else void link();
  }, [address, online, inRun, linkedAddress, link]);

  return null;
}
