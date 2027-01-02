import { Coins, Medal, Trophy, Wallet } from 'lucide-react';
import { howItEnded } from '../../lib/ending';
import { runQueue } from '../../lib/runQueue';
import { formatTime } from '../../lib/format';
import { useStore } from '../../store/useStore';
import { useWallet } from '../../wallet/walletStore';

export function GameOverScreen() {
  const run = useStore((state) => state.lastRun);
  const ending = useStore((state) => howItEnded(state.failureReason ?? ''));
  const canWithdraw = useStore((state) => state.user.coins >= state.gameConfig.minClaimAmount);
  const walletConnected = useWallet((state) => state.address !== null);
  const online = useStore((state) => state.connection === 'online');
  const { setGameState, startRun } = useStore.getState();

  if (!run) return null;
  const record = run.firstPlace ? 'First place this season' : run.newBest ? 'New record' : null;
  const stats: [string, string | number][] = [
    ['Score', run.score],
    ['Best', run.bestScore],
    ['Distance', `${run.distance}m`],
    ['Time', formatTime(run.timeSurvived)],
    ['Cargo', run.cargoCollected],
    ['Credits', run.coins],
  ];

  return (
    <div className="crt-panel game-over-panel">
      <h2 className={`title ${record ? 'record-text' : 'emergency-text'}`}>{record ?? 'CRITICAL FAILURE'}</h2>
      {ending && <p className={`failure-reason ${record ? 'after-record' : ''}`}>Run ended: {ending}.</p>}
      <div className="run-summary-grid">
        {stats.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {run.practice ? (
        <p className="notice">Practice run: there was no contact with the server for a while, so this one gives no credits.</p>
      ) : (
        <p className="credits-earned">Credits Earned: +{run.coins} <Coins size={14} className="inline-icon" /></p>
      )}
      {!online && !run.practice && runQueue.all().length > 0 && (
        <p className="notice">Saved on this device. It will be sent when the server is reachable.</p>
      )}
      <div className="unlocks">
        {run.newBest && run.firstPlace && <p className="unlock-callout new-best"><Trophy size={18} /> New personal best</p>}
        {run.unlocked.length > 0 && <p className="unlock-callout"><Medal size={18} /> {run.unlocked.join(', ')} unlocked</p>}
        {run.bonuses.length > 0 && (
          <div className="unlock-callout"><Medal size={18} /><ul aria-label="Missions complete">{run.bonuses.map((bonus) => <li key={bonus}>{bonus}</li>)}</ul></div>
        )}
        {walletConnected && canWithdraw && (
          <button className="unlock-callout" onClick={() => setGameState('WITHDRAW')}>
            <Wallet size={18} /> Withdraw your credits as SCR
          </button>
        )}
      </div>
      <div className="button-row">
        <button className="physical-btn" onClick={() => setGameState('MENU')}>Return to Menu</button>
        <button className="physical-btn primary" onClick={startRun}>PLAY AGAIN</button>
      </div>
    </div>
  );
}
