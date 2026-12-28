import { useEffect } from 'react';
import type { LeaderboardPeriod } from 'shared';
import { loadLeaderboard } from '../../lib/session';
import { useStore } from '../../store/useStore';
import { Panel } from './Panel';

const PERIODS: { id: LeaderboardPeriod; label: string }[] = [
  { id: 'weekly', label: 'Weekly' },
  { id: 'allTime', label: 'All-Time' },
];

export function LeaderboardScreen() {
  const period = useStore((state) => state.leaderboardPeriod);

  useEffect(() => {
    void loadLeaderboard();
  }, []);

  return (
    <Panel title="TOP RUNNERS" exit="Exit Terminal" className="leaderboard-panel">
      <div className="button-row leaderboard-tabs">
        {PERIODS.map(({ id, label }) => (
          <button
            key={id}
            className={`physical-btn ${period === id ? 'tab-active' : 'tab-inactive'}`}
            aria-pressed={period === id}
            onClick={() => {
              if (period !== id) void loadLeaderboard(id);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Runners period={period} />
    </Panel>
  );
}

function Runners({ period }: { period: LeaderboardPeriod }) {
  const runners = useStore((state) => state.topRunners);
  const failed = useStore((state) => state.leaderboardError);
  const online = useStore((state) => state.connection === 'online');
  const user = useStore((state) => state.user);

  if (failed) {
    return (
      <div className="leaderboard-message" role="alert">
        <p>Can't load the leaderboard.</p>
        <button className="physical-btn" onClick={() => void loadLeaderboard()}>Try again</button>
      </div>
    );
  }
  if (!runners) {
    return (
      <p className="leaderboard-message" role="status">
        {online ? 'Loading...' : 'The server is waking up. This can take a minute.'}
      </p>
    );
  }
  if (runners.length === 0) {
    return <p className="leaderboard-message">{period === 'weekly' ? 'No runs in the last 7 days. Be the first!' : 'No runs yet. Be the first!'}</p>;
  }
  return (
    <ol className="runner-list">
      {runners.map((runner) => {
        const own = runner.id === user.publicId || runner.id === user.id;
        return (
          <li key={runner.id} className={own ? 'own' : ''}>
            <span>{runner.username}{own && ' (You)'}</span>
            <span className="stat-value">{runner.highScore.toLocaleString()}</span>
          </li>
        );
      })}
    </ol>
  );
}
