import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { gradientOf, lookOf, PAINT_LOOKS, wornPaint } from '../../lib/paints';
import type { PaintLook } from '../../lib/paints';
import { payments } from '../../lib/payments';
import { connect, findPayments, followPayment, wearPaint } from '../../lib/session';
import { useStore } from '../../store/useStore';
import { sameAddress } from '../../wallet/address';
import { useWallet } from '../../wallet/walletStore';
import { ErrorBoundary } from '../ErrorBoundary';
import { Panel } from './Panel';

const PaintPurchase = lazy(() => import('../../wallet/PaintPurchase'));

/** The ship stands in the dock behind this screen and takes on the chosen colour at once. */
export function HangarScreen() {
  const skins = useStore((state) => state.shipSkins);
  const selected = useStore((state) => state.selectedSkinId);
  const user = useStore((state) => state.user);
  const online = useStore((state) => state.connection === 'online');
  const wanted = useStore((state) => lookOf(state.paintPreview));
  const preview = wanted && !user.paints?.includes(wanted.id) ? wanted : undefined;
  const worn = wornPaint(user);
  const { selectSkin } = useStore.getState();
  const show = (paintPreview: string | null) => useStore.setState({ paintPreview });

  // A payment whose page was closed too early is found here.
  useEffect(() => {
    if (online && user.walletAddress) void findPayments().catch(() => undefined);
  }, [online, user.walletAddress]);
  useEffect(() => {
    // Whoever comes back while a payment is on its way sees that first.
    show(PAINT_LOOKS.find(({ id }) => payments.underway(id))?.id ?? null);
    return () => show(null);
  }, []);

  return (
    <div className="hangar-screen">
      <div className="dock-slot" data-dock="ship" />
      <Panel title="SHIP HANGAR" exit="Exit Hangar" className="hangar-panel">
        <div className="skin-grid">
          {skins.map((skin) => {
            const on = selected === skin.id && !worn && !preview;
            return (
              <button
                key={skin.id}
                className={`skin-card ${on ? 'selected' : ''}`}
                aria-pressed={on}
                onClick={() => {
                  show(null);
                  selectSkin(skin.id);
                  if (worn) wearPaint('');
                }}
                disabled={!skin.unlocked}
              >
                <span className="skin-swatch" style={{ background: skin.color, color: skin.color }} />
                <strong>{skin.name}</strong>
                <small>{!skin.unlocked ? skin.unlock : on ? 'Equipped' : 'Available'}</small>
              </button>
            );
          })}
        </div>
        <h3 className="paint-heading">Paints for SCR</h3>
        <div className="paint-grid">
          {PAINT_LOOKS.map((look) => {
            const own = user.paints?.includes(look.id);
            const on = preview ? preview === look : worn === look;
            return (
              <button
                key={look.id}
                className={`skin-card paint-card ${on ? 'selected' : ''}`}
                aria-pressed={on}
                onClick={() => {
                  show(own ? null : look.id);
                  if (own && worn !== look) wearPaint(look.id);
                }}
              >
                <span className="paint-swatch"><span style={{ background: gradientOf(look) }} /></span>
                <strong>{look.name}</strong>
                <small>{!own ? `${look.price} SCR` : worn === look ? 'Equipped' : 'Available'}</small>
              </button>
            );
          })}
        </div>
        <div className="paint-box" role="status">
          {preview ? <Purchase key={preview.id} look={preview} /> : <p className="notice">{worn ? `${worn.name} is on your ship, and everybody sees it in Ranks.` : 'Choose a paint to see it on your ship.'}</p>}
        </div>
      </Panel>
    </div>
  );
}

/** Needs no wallet: after a reload, the payment goes on even if the wallet is not connected any more. */
function PaymentUnderway({ look, onEnd }: { look: PaintLook; onEnd: (problem: string | null) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let closed = false;
    void followPayment(look.id).then((answer) => {
      if (closed) return;
      if (payments.underway(look.id)) setProblem(answer);
      else onEnd(answer);
    });
    return () => {
      closed = true;
    };
  }, [look.id, onEnd, round]);

  if (!problem) return <Step text="Your payment is on its way. The paint opens in a moment, and you don't have to wait here." button="Confirming..." />;
  return <Step error text={problem} button="Check again" onClick={() => { setProblem(null); setRound(round + 1); }} />;
}

/** What is missing before the wallet can pay, one thing at a time. */
function Purchase({ look }: { look: PaintLook }) {
  const [paying, setPaying] = useState(() => Boolean(payments.underway(look.id)));
  const [problem, setProblem] = useState<string | null>(null);
  const end = useCallback((answer: string | null) => {
    setProblem(answer);
    setPaying(false);
  }, []);
  const online = useStore((state) => state.connection === 'online');
  const linkedAddress = useStore((state) => state.user.walletAddress);
  const address = useWallet((state) => state.address);
  const linking = useWallet((state) => state.linking);
  const linkError = useWallet((state) => state.linkError);
  const { openModal, retryLink } = useWallet.getState();

  if (paying) return <PaymentUnderway look={look} onEnd={end} />;
  if (!online) return <Step text="The server is not reachable right now, so nothing can be bought." button="Try again" onClick={() => void connect()} />;
  if (!address) return <Step text={`${look.name} costs ${look.price} SCR from your wallet.`} button="Link wallet" onClick={openModal} />;
  if (!sameAddress(address, linkedAddress)) {
    return <Step text={linking ? 'Confirm the link request in your wallet.' : linkError ?? 'This wallet is not linked to your pilot yet.'} button={linking ? 'Waiting...' : 'Sign and link'} onClick={linking ? undefined : retryLink} />;
  }
  return (
    <ErrorBoundary message="The paint shop could not be loaded.">
      <Suspense fallback={<p className="notice">Loading...</p>}>
        <PaintPurchase look={look} refused={problem} onPaid={() => setPaying(true)} />
      </Suspense>
    </ErrorBoundary>
  );
}

/** One sentence and one button. Without `onClick` the button waits. */
export function Step({ text, button, onClick, error }: { text: string; button: string; onClick?: () => void; error?: boolean }) {
  const end = useRef<HTMLButtonElement>(null);
  // On a phone the button would lie below the visible part of the panel.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [text]);
  return (
    <>
      <p className={`notice ${error ? 'notice-error' : ''}`}>{text}</p>
      <button ref={end} className="physical-btn primary" onClick={onClick} disabled={!onClick}>{button}</button>
    </>
  );
}
