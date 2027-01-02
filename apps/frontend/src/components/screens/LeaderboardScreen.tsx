import { useEffect, useState } from 'react';
import type { LeaderboardPeriod } from 'shared';
import { formatDay, formatTimeLeft, pilotName, seasonName, seasonNow } from '../../lib/format';
import { loadLeaderboard } from '../../lib/session';
import { useStore } from '../../store/useStore';
import { PilotName } from '../PilotName';
import { Panel } from './Panel';

const PERIODS: { id: LeaderboardPeriod; label: string; empty: string }[] = [
  { id: 'season', label: 'Season', empty: 'No runs this month yet. Be the first!' },
  { id: 'weekly', label: 'Weekly', empty: 'No runs in the last 7 days. Be the first!' },
  { id: 'allTime', label: 'All-Time', empty: 'No runs yet. Be the first!' },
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
      <SeasonInfo />
      <Runners empty={PERIODS.find(({ id }) => id === period)!.empty} />
    </Panel>
  );
}

/** The page knows the calendar itself, so this is there before the server has answered. */
function SeasonInfo() {
  const period = useStore((state) => state.leaderboardPeriod);
  const season = useStore((state) => state.season);
  const [here] = useState(() => seasonNow(Date.now()));
  if (period !== 'season') return null;
  const { id, secondsLeft } = season ?? here;
  const winner = season?.lastWinner;
  return (
    <p className="season-info">
      {seasonName(id)} season, {formatTimeLeft(secondsLeft)} left.
      {winner && <> Last winner: <strong>{pilotName(winner.username)}</strong> with {winner.highScore.toLocaleString('en')}.</>}
    </p>
  );
}

const TryAgain = () => <button className="physical-btn" onClick={() => void loadLeaderboard()}>Try again</button>;

function Runners({ empty }: { empty: string }) {
  const runners = useStore((state) => state.topRunners);
  const from = useStore((state) => state.boardFrom);
  const failed = useStore((state) => state.leaderboardError);
  const user = useStore((state) => state.user);

  if (!runners) {
    return failed ? (
      <div className="leaderboard-message" role="alert">
        <p>Can't load the leaderboard.</p>
        <TryAgain />
      </div>
    ) : <p className="leaderboard-message" role="status">Getting the latest scores...</p>;
  }
  if (runners.length === 0) return <p className="leaderboard-message">{empty}</p>;
  return (
    <>
      {from && <div className="board-from"><p>As of {formatDay(from)}.</p>{failed && <TryAgain />}</div>}
    <ol className="runner-list">
      {runners.map((runner) => {
        const own = runner.id === user.publicId || runner.id === user.id;
        return (
          // With the score in its key, a row that has just changed fades in.
          <li key={`${runner.id} ${runner.highScore}`} className={`fade-in-ticker ${own ? 'own' : ''}`}>
            <span><PilotName {...runner} />{own && ' (You)'}</span>
            <span className="stat-value">{runner.highScore.toLocaleString('en')}</span>
          </li>
        );
      })}
    </ol>
    </>
  );
}
