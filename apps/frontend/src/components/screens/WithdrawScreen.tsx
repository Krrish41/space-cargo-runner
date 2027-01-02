import { lazy, Suspense } from 'react';
import { useStore } from '../../store/useStore';
import { sameAddress } from '../../wallet/address';
import { useWallet } from '../../wallet/walletStore';
import { ErrorBoundary } from '../ErrorBoundary';
import { Panel } from './Panel';
import { CreditBalance } from './ShopScreen';

const WithdrawForm = lazy(() => import('../../wallet/WithdrawForm'));

export function WithdrawScreen() {
  const address = useWallet((state) => state.address);
  const linking = useWallet((state) => state.linking);
  const linkError = useWallet((state) => state.linkError);
  const retryLink = useWallet((state) => state.retryLink);
  const linkedAddress = useStore((state) => state.user.walletAddress);
  const linked = sameAddress(address, linkedAddress);

  return (
    <Panel
      title="WITHDRAW FUNDS" exit="Exit" className="shop-panel withdraw-panel"
      aside={!linked && <CreditBalance />}
      beside={<button className="physical-btn" onClick={() => useStore.getState().setGameState('HANGAR')}>Ship paints</button>}
    >
      {!address && (
        <div className="withdraw-empty">
          <p>Connect a wallet to withdraw credits as SCR tokens on SecureChain.</p>
          <button className="physical-btn primary" onClick={useWallet.getState().openModal}>Link wallet</button>
        </div>
      )}
      {address && !linked && (
        <div className="withdraw-empty">
          <p>{linking ? 'Confirm the link request in your wallet.' : linkError ?? 'This wallet is connected but not linked to your pilot yet.'}</p>
          <button className="physical-btn primary" onClick={retryLink} disabled={linking}>{linking ? 'Waiting...' : 'Sign and link'}</button>
        </div>
      )}
      {linked && (
        <ErrorBoundary message="The withdraw form could not be loaded.">
          <Suspense fallback={<p className="notice">Loading...</p>}>
            <WithdrawForm />
          </Suspense>
        </ErrorBoundary>
      )}
    </Panel>
  );
}
