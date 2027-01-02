import { useEffect, useState } from 'react';
import { dailyGoals, onDay } from 'shared';
import { HelpCircle, Medal, Palette, Rocket, Settings, Trophy, Wallet } from 'lucide-react';
import { TOUCH } from '../../lib/device';
import { formatDay, formatTimeLeft, pilotName, seasonName, seasonNow } from '../../lib/format';
import { dayAt, goalLabel, towards } from '../../lib/progress';
import { storage } from '../../lib/storage';
import { useStore } from '../../store/useStore';
import { PilotName } from '../PilotName';

const TUTORIAL_KEY = 'tutorialSeen';
/** Runs older than this are not news any more. */
const NEWS_MS = 86_400_000;

export function MenuScreen() {
  return (
    <div className="menu-screen">
      <h1 className="neon-title" data-dock="title">Space Cargo <br />Runner</h1>
      <Missions />
      <div className="dock-slot" data-dock="ship" />
      <FlightBoard />
    </div>
  );
}

function Missions() {
  const progress = useStore((state) => state.progress);
  const day = dayAt(useClock(60_000));
  const { today } = onDay(progress, day);
  return (
    <section className="mission-strip" aria-label="Missions of today">
      {dailyGoals(day).map((goal) => {
        const { text, share } = towards(today[goal.field], goal.target);
        return (
          <div key={goal.id} className={`mission-chip ${share === 1 ? 'completed' : ''}`}>
            <span>{goalLabel(goal)}</span>
            <strong>{share === 1 ? 'Done' : text}</strong>
            <div className="mission-meter" style={{ transform: `scaleX(${share})` }} />
          </div>
        );
      })}
    </section>
  );
}

function ago(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'now';
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

/** Only what the player can do something about, or what happens to their runs. */
function useServerNotice(): string | null {
  const connection = useStore((state) => state.connection);
  const maintenance = useStore((state) => state.gameConfig.maintenanceMode);
  const walletNeeded = useStore((state) => state.walletNeeded);

  if (connection === 'outdated') return 'There is a new version of the game. Reload the page to get it.';
  if (connection === 'offline') return 'You can still play: your runs are saved here and sent later.';
  if (connection !== 'online') return null;
  if (maintenance) return 'Scores are paused for maintenance. Runs are saved here and sent afterwards.';
  if (walletNeeded) return 'Your earlier pilot belongs to your wallet. Press Link wallet to get its credits and upgrades back.';
  return null;
}

function useClock(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** The flights to beat, and the runs that have just landed. */
function FlightBoard() {
  const records = useStore((state) => state.records);
  const feed = useStore((state) => state.liveFeed);
  const online = useStore((state) => state.connection === 'online');
  const best = useStore((state) => state.user.highScore);
  const notice = useServerNotice();
  const now = useClock(30_000);

  const season = seasonNow(now);
  const landed = feed.filter(({ at }) => at && now - Date.parse(at) < NEWS_MS).slice(0, 3);
  const top = records?.leaderboard.slice(0, 3) ?? [];

  return (
    <section className="flight-board" aria-label="Live feed">
      {top.length > 0 && (
        <>
          <h2>
            Record to beat
            {!online && records && <small>{formatDay(records.at)}</small>}
          </h2>
          <ol className="top-flights">
            {top.map((pilot) => (
              <li key={pilot.id}><span><PilotName {...pilot} /></span> <strong className="stat-value">{pilot.highScore.toLocaleString('en')}</strong></li>
            ))}
          </ol>
        </>
      )}
      {best > 0 && <p className="own-best"><span>Your best</span> <strong className="stat-value">{best.toLocaleString('en')}</strong></p>}
      <p className="season-left">
        <span className={`status-light ${online ? 'connected' : ''}`} />
        {seasonName(season.id)} season, {formatTimeLeft(season.secondsLeft)} left
      </p>
      {landed.length > 0 && <h2 className="landed">Just landed</h2>}
      {landed.map((run) => (
        <p key={`${run.id}-${run.at}`} className="comms-item fade-in-ticker">
          <strong>{pilotName(run.username)}</strong>
          <span className="comms-score">{run.highScore.toLocaleString('en')}</span>
          <span className="comms-time">{ago(run.at!, now)}</span>
        </p>
      ))}
      {notice && <p className="comms-notice" role="status">{notice}</p>}
    </section>
  );
}

export function Dashboard() {
  const { setGameState, startRun } = useStore.getState();
  const [newHere] = useState(() => storage.get(TUTORIAL_KEY) !== 'true');
  return (
    <nav className="console-dashboard" aria-label="Main menu">
      <button
        className="physical-btn primary start-btn"
        onClick={() => {
          storage.set(TUTORIAL_KEY, 'true');
          startRun();
        }}
      >
        <Rocket /> <span>START ENGINE</span>
      </button>
      {newHere && (
        <p className="steering-hint">
          {TOUCH ? 'Hold the left or right side to steer.' : 'Steer with the arrow keys or A and D. P pauses.'}
        </p>
      )}
      <div className="dashboard-grid">
        <button className="physical-btn" onClick={() => setGameState('SHOP')}><Settings size={18} /> <span>Upgrades</span></button>
        <button className="physical-btn" onClick={() => setGameState('HANGAR')}><Palette size={18} /> <span>Hangar</span></button>
        <button className="physical-btn" onClick={() => setGameState('ACHIEVEMENTS')}><Medal size={18} /> <span>Records</span></button>
        <button className="physical-btn" onClick={() => setGameState('LEADERBOARD')}><Trophy size={18} /> <span>Ranks</span></button>
        <button className="physical-btn" onClick={() => setGameState('WITHDRAW')}><Wallet size={18} /> <span>Withdraw</span></button>
        <button className="physical-btn" onClick={() => setGameState('HOW_TO_PLAY')}><HelpCircle size={18} /> <span>Guide</span></button>
      </div>
    </nav>
  );
}
