import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { dailyGoals, LONG_WAY, onDay } from 'shared';
import type { Goal, Tally } from 'shared';
import { FLOWN } from '../../lib/achievements';
import type { Achievement, AchievementGroup } from '../../lib/achievements';
import { formatTimeLeft } from '../../lib/format';
import { dayAt, goalLabel, goalReward, towards } from '../../lib/progress';
import { loadHonours, savedHonours } from '../../lib/session';
import type { Honours } from '../../lib/session';
import { useStore } from '../../store/useStore';
import { Panel } from './Panel';
import '../../styles/records.css';

const GROUPS: [group: AchievementGroup, title: string][] = [
  ['flights', 'First flights'],
  ['distance', 'Distance'],
  ['cargo', 'Cargo'],
  ['endurance', 'Endurance'],
  ['seasons', 'Seasons'],
  ['hangar', 'Hangar and wallet'],
];

/** The picture of each group, drawn on 24 x 24. */
const EMBLEMS: Record<AchievementGroup, string> = {
  flights: 'M12 3c3 2.5 4 6 4 9l3 4v2l-4-1h-6l-4 1v-2l3-4c0-3 1-6.5 4-9zM10 20v1.5M14 20v1.5M12 9v3',
  distance: 'M4 20 10 4M20 20 14 4M12 5v2M12 10v3M12 16v4',
  cargo: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9M8 5.25l8 4.5',
  endurance: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l3 2M10 2h4M18.5 5.5l1.5 1.5',
  seasons: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.5 5M17 6h3c0 3-1 5-3.5 5M12 14v4M8 20.5h8M9.5 18h5',
  hangar: 'M3 20V9l9-5 9 5v11M7 20v-8h10v8M12 12v8M10 15.5h.010M14 15.5h.010',
};

/** A hexagon with the picture of the group. The dots below say how hard it was. */
function Emblem({ group, rank }: { group: AchievementGroup; rank: number }) {
  return (
    <svg className="emblem" viewBox="0 0 48 52" width="48" height="52" fill="none" stroke="currentColor" aria-hidden="true">
      <path className="emblem-frame" d="M24 1.5 46 13v26L24 50.5 2 39V13z" strokeWidth="2" />
      <path d={EMBLEMS[group]} transform="translate(12 10)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      {[0, 1, 2].map((dot) => <circle key={dot} cx={17 + dot * 7} cy="41" r="1.8" strokeWidth="1" fill={dot <= rank ? 'currentColor' : 'none'} />)}
    </svg>
  );
}

const Meter = ({ share }: { share: number }) => <div className="record-meter"><div style={{ transform: `scaleX(${share})` }} /></div>;

/** The missions of a day, then those that stay, then the achievements. */
export function RecordsScreen() {
  const progress = useStore((state) => state.progress);
  const user = useStore((state) => state.user);
  const upgraded = useStore((state) => state.shieldLevel > 1 || state.fuelLevel > 1);
  const online = useStore((state) => state.connection === 'online');
  const [now] = useState(Date.now);
  const [honours, setHonours] = useState<Honours | null>(savedHonours);
  useEffect(() => {
    if (online) void loadHonours().then(setHonours, () => undefined);
  }, [online]);

  const { today, ever } = onDay(progress, dayAt(now));
  const place = honours?.bestPlace ?? null;
  const yes = (done: boolean) => Number(done);
  const achievements: (Achievement & { value: number })[] = [
    ...FLOWN.map((one) => ({ ...one, value: ever[one.field] })),
    { group: 'seasons', name: 'Top Ten', text: 'End a season among the ten best.', target: 1, value: yes(place !== null && place <= 10) },
    { group: 'seasons', name: 'Season Winner', text: 'End a season in first place.', target: 1, value: yes(place === 1) },
    { group: 'hangar', name: 'Reinforced', text: 'Buy an upgrade for your ship.', target: 1, value: yes(upgraded) },
    { group: 'hangar', name: 'Paid Out', text: 'Finish a withdrawal to your wallet.', target: 1, value: honours?.withdrawals ?? 0 },
    { group: 'hangar', name: 'Fresh Paint', text: 'Buy a paint with SCR.', target: 1, value: user.paints?.length ?? 0 },
  ];
  const done = achievements.filter(({ value, target }) => value >= target).length;

  return (
    <Panel title="PILOT RECORDS" exit="Exit Records" className="meta-panel records-panel">
      <section>
        <div className="record-heading">
          <h3>Missions of today</h3>
          <span>New ones in {formatTimeLeft(((dayAt(now) + 1) * 86_400_000 - now) / 1000)}</span>
        </div>
        <div className="daily-list">
          {dailyGoals(dayAt(now)).map((goal) => <Daily key={goal.id} goal={goal} today={today} />)}
        </div>
      </section>

      <section>
        <div className="record-heading"><h3>The long way</h3><span>In one run, each paid once</span></div>
        <div className="way-list">
          {['Distance', 'Cargo', 'Time'].map((title, i) => <Way key={title} title={title} goals={LONG_WAY.slice(i * 3, i * 3 + 3)} ever={ever} />)}
        </div>
      </section>

      <section>
        <div className="record-heading"><h3>Achievements</h3><span>{done} of {achievements.length}</span></div>
        {GROUPS.map(([group, title]) => (
          <div key={group} className="achievement-group">
            <h4>{title}</h4>
            <div className="achievement-grid">
              {achievements.filter((one) => one.group === group).map(({ name, text, target, value }, rank) => {
                const { text: numbers, share } = towards(value, target);
                return (
                  <div key={name} className={`achievement-card ${share === 1 ? 'unlocked' : ''}`}>
                    <Emblem group={group} rank={rank} />
                    <div>
                      <strong>{name}</strong>
                      <span>{text}</span>
                      {share < 1 && target > 1 && <><Meter share={share} /><small>{numbers}</small></>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </section>
    </Panel>
  );
}

function Daily({ goal, today }: { goal: Goal; today: Tally }) {
  const { text, share } = towards(today[goal.field], goal.target);
  return (
    <div className={`daily-row ${share === 1 ? 'completed' : ''}`}>
      <strong>{goalLabel(goal)}</strong>
      <span>{share === 1 ? <><Check size={18} /> {goalReward(goal)}</> : goalReward(goal)}</span>
      <Meter share={share} />
      <small>{text}</small>
    </div>
  );
}

function Way({ title, goals, ever }: { title: string; goals: readonly Goal[]; ever: Tally }) {
  const value = ever[goals[0].field];
  const next = goals.find(({ target }) => value < target);
  return (
    <div className="way-row">
      <div className="way-title"><strong>{title}</strong><small>{next ? towards(value, next.target).text : 'All done'}</small></div>
      <ol>
        {goals.map((goal) => (
          <li key={goal.id} className={value >= goal.target ? 'completed' : ''}>
            <Meter share={towards(value, goal.target).share} />
            <strong>{value >= goal.target && <Check size={16} />}{goal.target.toLocaleString('en-US')}{goal.field === 'bestDistance' ? 'm' : goal.field === 'bestSeconds' ? 's' : ''}</strong>
            <span>{goalReward(goal)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
