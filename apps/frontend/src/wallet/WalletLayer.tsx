import { useCallback, useEffect, useRef } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useConnection, useDisconnect, useSignMessage, WagmiProvider } from 'wagmi';
import { linkWallet } from '../lib/session';
import { useStore } from '../store/useStore';
import { withAccess } from './access';
import { queryClient, wagmiConfig } from './config';
import ProvenanceWalletModal from './ProvenanceWalletModal';
import { useWallet } from './walletStore';

/** Loaded on demand, the first time the player asks for a wallet or comes back with one connected. */
export default function WalletLayer() {
  const modalOpen = useWallet((state) => state.modalOpen);
  const closeModal = useWallet((state) => state.closeModal);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <WalletLink />
        <ProvenanceWalletModal isOpen={modalOpen} onClose={closeModal} />
      </QueryClientProvider>
    </WagmiProvider>
  );
}

/** Keeps the wallet store in step with wagmi, and links a newly connected wallet to the pilot. */
function WalletLink() {
  const { address } = useConnection();
  const { mutateAsync: signMessage } = useSignMessage();
  const { mutate: disconnect } = useDisconnect();
  const online = useStore((state) => state.connection === 'online');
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
        disconnect();
      },
    });
  }, [address, disconnect, link]);

  // Ask once per wallet. A pilot who says no can use the button in the withdraw screen.
  useEffect(() => {
    if (!address || !online || askedFor.current === address) return;
    if (linkedAddress?.toLowerCase() === address.toLowerCase()) return;
    askedFor.current = address;
    void link();
  }, [address, online, linkedAddress, link]);

  return null;
}
