import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, Check, Copy, Download, ExternalLink, Loader2, Smartphone, Wallet, X } from 'lucide-react';
import { useConnect, useConnection, useConnectors, useDisconnect } from 'wagmi';
import type { Connector } from 'wagmi';
import { useEscape } from '../lib/useEscape';
import { useStore } from '../store/useStore';
import { explain } from './access';
import { sameAddress, shortAddress } from './address';
import { useWallet } from './walletStore';

type Stage = 'choose' | 'connecting' | 'error' | 'install' | 'openInWallet' | 'openInBrowser' | 'warning';

type InjectedWindow = Window & { ethereum?: { isMetaMask?: boolean; isRainbow?: boolean } };

// An iPad says that it is a Mac. A MacBook can have a touch screen too, but its main pointer is still the trackpad.
const isIPad = /Macintosh/.test(navigator.userAgent) && window.matchMedia('(pointer: coarse)').matches;
const isMobile = isIPad || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const isSocialApp = /Twitter|Instagram|FBAV|FB_IAB|Telegram|Line|Snapchat/i.test(navigator.userAgent);
const injected = () => (window as InjectedWindow).ethereum;

const dappPath = () => `${window.location.host}${window.location.pathname}`;
const WALLETS = {
  metamask: { label: 'MetaMask', deepLink: () => `https://metamask.app.link/dapp/${dappPath()}`, install: 'https://metamask.io/download/' },
  rainbow: { label: 'Rainbow', deepLink: () => `https://rnbwapp.com/dapp/${dappPath()}`, install: 'https://rainbow.me/download' },
};
const walletOf = (connector: Connector | null) => (connector?.name.toLowerCase().includes('rainbow') ? WALLETS.rainbow : WALLETS.metamask);

/** The wallet of a wallet app's browser is just called "Injected". */
const nameOf = (connector: Connector | null) => (connector && connector.id !== 'injected' ? connector.name : injected()?.isMetaMask ? 'MetaMask' : 'your wallet');

/** Linking a wallet that already has a pilot leaves these behind, so the player is asked first. */
function hasGuestProgress(): boolean {
  const { user, shieldLevel, fuelLevel } = useStore.getState();
  return !user.walletAddress && (user.coins > 0 || user.xp > 0 || shieldLevel > 1 || fuelLevel > 1);
}

export default function ProvenanceWalletModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { address, isConnected } = useConnection();
  const linkedAddress = useStore((state) => state.user.walletAddress);
  const isOther = Boolean(address && linkedAddress && !sameAddress(address, linkedAddress));

  useEffect(() => {
    if (isConnected && isOpen && !isOther) onClose();
  }, [isConnected, isOpen, isOther, onClose]);

  return (
    <AnimatePresence>
      {isOpen && !isConnected && <WalletDialog key="wallet-dialog" onClose={onClose} />}
      {isOpen && isOther && <OtherWalletDialog key="other-wallet" address={address!} linkedAddress={linkedAddress!} onClose={onClose} />}
    </AnimatePresence>
  );
}

/** The wallet now shows another account than the one that belongs to the pilot. */
function OtherWalletDialog({ address, linkedAddress, onClose }: { address: string; linkedAddress: string; onClose: () => void }) {
  const linking = useWallet((state) => state.linking);
  const linkError = useWallet((state) => state.linkError);
  const keep = () => {
    useWallet.getState().disconnect();
    onClose();
  };

  return (
    <DialogFrame title="Another wallet" onClose={keep} stage={linking ? 'linking' : 'other'}>
      <StageView
        tone="danger"
        icon={<AlertTriangle size={44} />}
        title="Change the wallet?"
        body={linkError ?? `Your pilot belongs to ${shortAddress(linkedAddress)}, but your wallet now uses ${shortAddress(address)}. If the new one already has a pilot, you switch to that pilot. If not, your pilot moves to it.`}
      >
        <div className="wallet-stage__actions">
          <button onClick={keep} className="physical-btn wallet-stage__cta-secondary">Keep the old one</button>
          <button onClick={() => useWallet.getState().retryLink()} disabled={linking} className="physical-btn primary wallet-stage__cta-inline">
            {linking ? 'Check your wallet...' : 'Use the new one'}
          </button>
        </div>
      </StageView>
    </DialogFrame>
  );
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

  useEffect(() => {
    if (stage !== 'connecting') return;
    const timer = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, [stage]);

  const proceed = async (connector: Connector) => {
    setSlow(false);
    setStage('connecting');
    try {
      // Clears a half-finished connection from an earlier visit.
      await disconnect({ connector }).catch(() => undefined);
      // On whatever network the wallet uses: linking only needs a signature. The first withdrawal adds the game's network.
      await connect({ connector });
    } catch (reason) {
      const message = explain(reason, 'You declined the connection request. Choose a wallet to try again.');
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

  // The browser of a wallet app has exactly one wallet, so the tap on "Link wallet" is choice enough.
  // Wallets forbid asking without a tap, and some add themselves only after the page has started.
  const opened = useRef(false);
  const inApp = isMobile && injected() ? connectors.find((item) => item.id === 'injected') : undefined;
  useEffect(() => {
    if (opened.current || !inApp) return;
    opened.current = true;
    choose(inApp);
  });

  // Installed wallets announce themselves, with an id like "io.metamask". The fixed ones stand in for the rest: with
  // two wallets installed, only one of them is window.ethereum, and the other would look as if it were missing.
  const announced = connectors.filter((connector) => connector.id.includes('.'));
  const missing = connectors.filter((connector) => connector.id !== 'injected' && !announced.some((item) => item === connector || item.name === connector.name));
  const choices = inApp ? [inApp] : [...announced, ...missing];

  const stages: Record<Stage, ReactNode> = {
    choose: (
      <StageView icon={<Wallet size={44} />} title="System standby" body="Choose a wallet to link it to your pilot." />
    ),
    connecting: (
      <StageView
        icon={<Loader2 size={40} className="spin" />}
        title="Awaiting wallet"
        body={slow
          ? `Still waiting. Open ${nameOf(selected)} and look for a pending request or a login screen.`
          : `Confirm the connection request in ${nameOf(selected)}.`}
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
      <StageView icon={<Smartphone size={38} />} title={`Open in ${wallet.label}`} body={`Mobile browsers can't link a wallet directly. Open the game in the browser inside ${wallet.label}, and tap Link wallet there.`}>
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
    <DialogFrame
      title="Link your wallet"
      onClose={onClose}
      stage={stage}
      aside={
        <div className="wallet-modal__providers">
          {choices.map((connector) => (
            <button key={connector.uid} onClick={() => choose(connector)} className={`provider-btn ${selected?.uid === connector.uid ? 'selected' : ''}`} disabled={stage === 'connecting'}>
              <span className="provider-btn__icon"><Wallet size={18} /></span>
              <span className="provider-btn__name">{nameOf(connector)}</span>
            </button>
          ))}
        </div>
      }
    >
      {stages[stage]}
    </DialogFrame>
  );
}

function DialogFrame({ title, stage, aside, onClose, children }: { title: string; stage: string; aside?: ReactNode; onClose: () => void; children: ReactNode }) {
  const titleId = useId();
  useEscape(onClose);
  return (
    <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="modal-dismiss" onClick={onClose} />
      <motion.div
        className="wallet-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        initial={{ scale: 0.94, y: 12 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.94, y: 12 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      >
        <button onClick={onClose} className="wallet-modal__close" aria-label="Close"><X size={22} /></button>

        <div className="wallet-modal__aside">
          <div className="wallet-modal__brand">
            <span className="wallet-modal__eyebrow">Provider Uplink</span>
            <h3 className="wallet-modal__aside-title" id={titleId}>{title}</h3>
          </div>
          {aside}
          <div className="wallet-modal__note">
            <span className="status-light connected" />
            Non-custodial. We never touch your keys.
          </div>
        </div>

        <div className="wallet-modal__stage" aria-live="polite">
          <motion.div key={stage} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="wallet-stage__inner">
            {children}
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
