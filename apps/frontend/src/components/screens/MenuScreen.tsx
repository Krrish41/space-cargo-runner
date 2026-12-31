import { useEffect, useState } from 'react';
import { HelpCircle, Medal, Palette, Rocket, Settings, Trophy, Wallet } from 'lucide-react';
import { storage } from '../../lib/storage';
import { useStore } from '../../store/useStore';

const TUTORIAL_KEY = 'tutorialSeen';
const TOUCH = window.matchMedia('(pointer: coarse)').matches;

export function MenuScreen() {
  const missions = useStore((state) => state.missions);
  const [showBrief, setShowBrief] = useState(() => storage.get(TUTORIAL_KEY) !== 'true');

  return (
    <div className="menu-screen">
      <h1 className="neon-title">Space Cargo <br />Runner</h1>

      {showBrief && (
        <div className="tutorial-brief">
          <div>
            <strong>First flight brief</strong>
            <span>
              {TOUCH
                ? 'Hold the left or right half of the screen to steer.'
                : 'Steer with the arrow keys or A and D. Press P or Space to pause.'}{' '}
              Collect cargo, fuel, and power-ups. Dodge asteroids, mines, and debris.
            </span>
          </div>
          <button
            className="icon-btn"
            aria-label="Dismiss briefing"
            onClick={() => {
              storage.set(TUTORIAL_KEY, 'true');
              setShowBrief(false);
            }}
          >
            OK
          </button>
        </div>
      )}

      <div className="mission-strip">
        {missions.map((mission) => (
          <div key={mission.id} className={`mission-chip ${mission.completed ? 'completed' : ''}`}>
            <span>{mission.label}</span>
            <strong>{mission.completed ? 'Done' : `${mission.progress} / ${mission.target}`}</strong>
          </div>
        ))}
      </div>

      <LiveComms />
    </div>
  );
}

function ago(iso: string | undefined): string | null {
  const minutes = iso ? Math.floor((Date.now() - Date.parse(iso)) / 60_000) : NaN;
  if (Number.isNaN(minutes)) return null;
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

function useServerNotice(): string | null {
  const connection = useStore((state) => state.connection);
  const maintenance = useStore((state) => state.gameConfig.maintenanceMode);
  const walletNeeded = useStore((state) => state.walletNeeded);
  const [slow, setSlow] = useState(false);

  // A server that is awake answers within a second or two, so do not flash a message for that.
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 2500);
    return () => clearTimeout(timer);
  }, []);

  if (connection === 'outdated') return 'There is a new version of the game. Reload the page to get it.';
  if (connection === 'offline') return "Can't reach the server. You can still play: runs are saved here and sent when it is back.";
  if (connection === 'connecting') return slow ? 'The server is waking up, which can take a minute. You can play now: runs are saved and sent later.' : null;
  if (maintenance) return 'Scores are paused for maintenance. Runs are saved here and sent afterwards.';
  if (walletNeeded) return 'Your earlier pilot belongs to your wallet. Press Link wallet to get its credits and upgrades back.';
  return null;
}

function LiveComms() {
  const feed = useStore((state) => state.liveFeed);
  const online = useStore((state) => state.connection === 'online');
  const notice = useServerNotice();

  return (
    <section className="live-comms-ticker" aria-label="Live feed">
      <h2 className="comms-header">
        <span className={`status-light ${online ? 'connected' : 'disconnected'}`} />
        GLOBAL LIVE COMMS LINK
      </h2>
      <div className="comms-list">
        {notice && <p className="comms-notice" role="status">{notice}</p>}
        {feed.length === 0 && !notice && <span className="blinking">Awaiting incoming transmissions...</span>}
        {feed.map((run, index) => {
          const time = ago(run.at);
          return (
            <div key={`${run.id}-${run.at ?? index}`} className="comms-item fade-in-ticker">
              {time && <span className="comms-time">[{time}]</span>}
              <span>
                <strong>{run.username}</strong> scored <span className="comms-score">{run.highScore.toLocaleString()}</span>{' '}
                <small>(+{run.xp} XP)</small>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Dashboard() {
  const { setGameState, startRun } = useStore.getState();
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
