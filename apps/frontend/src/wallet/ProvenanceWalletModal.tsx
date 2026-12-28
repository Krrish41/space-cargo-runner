import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, Check, Copy, Download, ExternalLink, Loader2, Smartphone, Wallet, X } from 'lucide-react';
import { useConnect, useConnection, useConnectors, useDisconnect } from 'wagmi';
import type { Connector } from 'wagmi';
import { useEscape } from '../lib/useEscape';
import { useStore } from '../store/useStore';
import { secureChain } from './config';

type Stage = 'choose' | 'connecting' | 'error' | 'install' | 'openInWallet' | 'openInBrowser' | 'warning';

type InjectedWindow = Window & { ethereum?: { isMetaMask?: boolean; isRainbow?: boolean } };

const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const isSocialApp = /Twitter|Instagram|FBAV|FB_IAB|Telegram|Line|Snapchat/i.test(navigator.userAgent);
const injected = () => (window as InjectedWindow).ethereum;

const dappPath = () => `${window.location.host}${window.location.pathname}`;
const WALLETS = {
  metamask: { label: 'MetaMask', deepLink: () => `https://metamask.app.link/dapp/${dappPath()}`, install: 'https://metamask.io/download/' },
  rainbow: { label: 'Rainbow', deepLink: () => `https://rnbwapp.com/dapp/${dappPath()}`, install: 'https://rainbow.me/download' },
};
const walletOf = (connector: Connector | null) => (connector?.name.toLowerCase().includes('rainbow') ? WALLETS.rainbow : WALLETS.metamask);

/** Linking a wallet that already has a pilot leaves these behind, so the player is asked first. */
function hasGuestProgress(): boolean {
  const { user, shieldLevel, fuelLevel } = useStore.getState();
  return !user.walletAddress && (user.coins > 0 || user.xp > 0 || shieldLevel > 1 || fuelLevel > 1);
}

function describeError(error: unknown): string {
  const { name, message = '', shortMessage } = (error ?? {}) as { name?: string; message?: string; shortMessage?: string };
  const text = message.toLowerCase();
  if (name === 'UserRejectedRequestError' || /user (rejected|denied)/.test(text)) return 'You declined the connection request. Choose a wallet to try again.';
  if (text.includes('resource unavailable') || text.includes('already processing')) return 'Your wallet already has an open request. Click the wallet extension to continue.';
  return shortMessage || message.split('\n')[0] || 'The connection failed.';
}

export default function ProvenanceWalletModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { isConnected } = useConnection();
  const connectors = useConnectors();
  const { mutateAsync: connect } = useConnect();
  const triedAutoConnect = useRef(false);

  useEffect(() => {
    if (isConnected && isOpen) onClose();
  }, [isConnected, isOpen, onClose]);

  // Inside a wallet app's browser there is only one wallet to pick, so connect once by itself.
  useEffect(() => {
    if (triedAutoConnect.current || isConnected || !isMobile || !injected() || hasGuestProgress()) return;
    const connector = connectors.find((item) => item.id === 'injected');
    if (!connector) return;
    triedAutoConnect.current = true;
    connect({ connector }).catch(() => undefined);
  }, [connect, connectors, isConnected]);

  return <AnimatePresence>{isOpen && <WalletDialog key="wallet-dialog" onClose={onClose} />}</AnimatePresence>;
}

function WalletDialog({ onClose }: { onClose: () => void }) {
  const connectors = useConnectors();
  const { mutateAsync: connect } = useConnect();
  const { mutateAsync: disconnect } = useDisconnect();
  const [stage, setStage] = useState<Stage>('choose');
  const [selected, setSelected] = useState<Connector | null>(null);
  const [error, setError] = useState('');
  const [slow, setSlow] = useState(false);
  const wallet = walletOf(selected);
  useEscape(onClose);

  useEffect(() => {
    if (stage !== 'connecting') return;
    const timer = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, [stage]);

  const proceed = async (picked: Connector) => {
    // A wallet app's browser has exactly one wallet, whichever button was used.
    const connector = (isMobile && connectors.find((item) => item.id === 'injected')) || picked;
    setSlow(false);
    setStage('connecting');
    try {
      // Clears a half-finished connection from an earlier visit.
      await disconnect({ connector }).catch(() => undefined);
      await connect({ connector, chainId: secureChain.id });
    } catch (reason) {
      const message = describeError(reason);
      if (message.toLowerCase().includes('already connected')) return;
      setError(message);
      setStage('error');
    }
  };

  const choose = (connector: Connector) => {
    setSelected(connector);
    const provider = injected();
    if (isMobile && !provider) {
      setStage(isSocialApp ? 'openInBrowser' : 'openInWallet');
      return;
    }
    if (!isMobile && ((connector.id === 'metaMask' && !provider?.isMetaMask) || (connector.id === 'rainbow' && !provider?.isRainbow))) {
      setStage('install');
      return;
    }
    if (hasGuestProgress()) setStage('warning');
    else void proceed(connector);
  };

  const back = () => {
    setStage('choose');
    setSelected(null);
  };

  const choices = connectors.filter(
    (connector, index) => connector.id !== 'injected' && connectors.findIndex((item) => item.name === connector.name) === index
  );

  const stages: Record<Stage, ReactNode> = {
    choose: (
      <StageView icon={<Wallet size={44} />} title="System standby" body="Choose a wallet to link it to your pilot." />
    ),
    connecting: (
      <StageView
        icon={<Loader2 size={40} className="spin" />}
        title="Awaiting wallet"
        body={slow
          ? `Still waiting. Open ${selected?.name ?? 'your wallet'} and look for a pending request or a login screen.`
          : `Confirm the connection request in ${selected?.name ?? 'your wallet'}.`}
      />
    ),
    error: (
      <StageView tone="danger" icon={<AlertCircle size={40} />} title="Connection failed" body={error}>
        <BackLink onClick={back} />
      </StageView>
    ),
    install: (
      <StageView tone="soft" icon={<Download size={38} />} title={`${wallet.label} not detected`} body="Install the browser extension, then reload this page and link again.">
        <a href={wallet.install} target="_blank" rel="noreferrer" className="physical-btn primary wallet-stage__cta">Install {wallet.label} <ExternalLink size={16} /></a>
        <BackLink onClick={back} />
      </StageView>
    ),
    openInWallet: (
      <StageView icon={<Smartphone size={38} />} title={`Open in ${wallet.label}`} body={`Mobile browsers can't link a wallet directly. Open the game in the browser inside ${wallet.label} and it links by itself.`}>
        <a href={wallet.deepLink()} className="physical-btn primary wallet-stage__cta">Open in {wallet.label} <ExternalLink size={16} /></a>
        <CopyLink />
        <a href={wallet.install} target="_blank" rel="noreferrer" className="wallet-stage__link">Get {wallet.label}</a>
        <BackLink onClick={back} />
      </StageView>
    ),
    openInBrowser: (
      <StageView tone="soft" icon={<ExternalLink size={36} />} title="Open in your browser" body={`This view can't reach a wallet. Use its menu to open the page in your browser, or open it in ${wallet.label}.`}>
        <a href={wallet.deepLink()} className="physical-btn primary wallet-stage__cta">Open in {wallet.label} <ExternalLink size={16} /></a>
        <CopyLink />
        <BackLink onClick={back} />
      </StageView>
    ),
    warning: (
      <StageView tone="danger" icon={<AlertTriangle size={44} />} title="Heads up" body="If this wallet already has a pilot, you switch to that pilot and leave your guest progress behind. If not, your progress is kept. Continue?">
        <div className="wallet-stage__actions">
          <button onClick={back} className="physical-btn wallet-stage__cta-secondary">Keep playing</button>
          <button onClick={() => selected && void proceed(selected)} className="physical-btn primary wallet-stage__cta-inline">Link anyway</button>
        </div>
      </StageView>
    ),
  };

  return (
    <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="modal-dismiss" onClick={onClose} />
      <motion.div
        className="wallet-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-title"
        initial={{ scale: 0.94, y: 12 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.94, y: 12 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      >
        <button onClick={onClose} className="wallet-modal__close" aria-label="Close"><X size={22} /></button>

        <div className="wallet-modal__aside">
          <div className="wallet-modal__brand">
            <span className="wallet-modal__eyebrow">Provider Uplink</span>
            <h3 className="wallet-modal__aside-title" id="wallet-title">Link your wallet</h3>
          </div>
          <div className="wallet-modal__providers">
            {choices.map((connector) => (
              <button key={connector.uid} onClick={() => choose(connector)} className={`provider-btn ${selected?.uid === connector.uid ? 'selected' : ''}`} disabled={stage === 'connecting'}>
                <span className="provider-btn__icon"><Wallet size={18} /></span>
                <span className="provider-btn__name">{connector.name}</span>
              </button>
            ))}
          </div>
          <div className="wallet-modal__note">
            <span className="status-light connected" />
            Non-custodial. We never touch your keys.
          </div>
        </div>

        <div className="wallet-modal__stage" aria-live="polite">
          <motion.div key={stage} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="wallet-stage__inner">
            {stages[stage]}
          </motion.div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function StageView({ icon, title, body, tone, children }: { icon: ReactNode; title: string; body: string; tone?: 'soft' | 'danger'; children?: ReactNode }) {
  return (
    <>
      <div className={`wallet-stage__halo ${tone ? `wallet-stage__halo--${tone}` : ''}`}>{icon}</div>
      <h2 className="wallet-stage__title">{title}</h2>
      <p className="wallet-stage__body">{body}</p>
      {children}
    </>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return <button onClick={onClick} className="wallet-stage__link">Back to wallets</button>;
}

function CopyLink() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button onClick={copy} className="wallet-stage__ghost-btn">
      {copied ? <><Check size={15} /> Link copied</> : <><Copy size={15} /> Copy game link</>}
    </button>
  );
}
