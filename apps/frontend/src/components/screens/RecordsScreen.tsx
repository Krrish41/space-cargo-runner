import { Check, Medal } from 'lucide-react';
import { useStore } from '../../store/useStore';
import { Panel } from './Panel';

export function RecordsScreen() {
  const achievements = useStore((state) => state.achievements);
  const missions = useStore((state) => state.missions);

  return (
    <Panel title="PILOT RECORDS" exit="Exit Records">
      <div className="achievement-grid">
        {achievements.map((achievement) => (
          <div key={achievement.id} className={`achievement-card ${achievement.unlocked ? 'unlocked' : ''}`}>
            <div className="card-heading">
              <Medal size={24} />
              <strong>{achievement.name}</strong>
            </div>
            <span>{achievement.description}</span>
          </div>
        ))}
      </div>
      <div className="mission-list">
        {missions.map((mission) => (
          <div key={mission.id} className={`mission-row ${mission.completed ? 'completed' : ''}`}>
            <span>{mission.label}</span>
            <div className="mission-progress">
              <div style={{ width: `${(mission.progress / mission.target) * 100}%` }} />
            </div>
            <strong>{mission.completed ? <><Check size={18} /> {mission.reward}</> : `Reward: ${mission.reward}`}</strong>
          </div>
        ))}
      </div>
    </Panel>
  );
}
