import { Coins, LogOut, User, Wallet } from 'lucide-react';
import { pilotName } from '../lib/format';
import { useStore } from '../store/useStore';
import { sameAddress } from '../wallet/address';
import { useWallet } from '../wallet/walletStore';

/** Top right corner: who is flying, their credits, and the wallet button. */
export function PlayerPanel({ onRename }: { onRename: () => void }) {
  const username = useStore((state) => state.user.username);
  const coins = useStore((state) => state.user.coins);
  const linkedAddress = useStore((state) => state.user.walletAddress);
  const address = useWallet((state) => state.address);
  const linked = sameAddress(address, linkedAddress);
  const { openModal, disconnect } = useWallet.getState();

  return (
    <div className="console-interactive wallet-panel-container">
      <div className="player-id-panel">
        {linked && <div className="status-light connected" />}
        <div className="player-row">
          <div className="profile-avatar">
            <User size={24} color={linked ? 'var(--primary)' : '#8899b5'} />
          </div>
          <div className="pilot-meta">
            <span className="panel-label">
              {linked ? <>LINKED<span className="pilot-long"> PILOT</span></> : 'PILOT'}
              <span className="credits-short"> &middot; {coins} <Coins size={12} className="inline-icon" /></span>
            </span>
            <button className="pilot-name" onClick={onRename} title="Change name">{pilotName(username)}</button>
          </div>
          <div className="wallet-credits">
            <span className="panel-label">CREDITS</span>
            <strong>{coins} <Coins size={14} className="inline-icon" /></strong>
          </div>
          {address ? (
            <button className="disconnect-btn" onClick={() => disconnect()} title="Disconnect wallet" aria-label="Disconnect wallet">
              <LogOut size={16} />
            </button>
          ) : (
            <button className="physical-btn link-wallet-btn" onClick={openModal} aria-label="Link wallet">
              <Wallet size={16} /> <span>LINK<span className="pilot-long"> WALLET</span></span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
