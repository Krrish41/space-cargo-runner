import { Coins, Gauge, Medal, Rocket, Shield, Trophy } from 'lucide-react';
import { POWER_UP_SECONDS } from 'shared';
import { spriteUrl } from '../../game/sprites';
import { TOUCH } from '../../lib/device';
import { Panel } from './Panel';

const ENTRIES: { image: string; name: string; text: string }[] = [
  { image: 'controls', name: 'CONTROLS', text: TOUCH
    ? 'Hold the left or right half of the screen to steer. The button at the top right pauses.'
    : 'Arrow keys or A and D, or hold the left or right half of the screen. P, Space or Esc pauses.' },
  { image: 'cargo', name: 'CARGO', text: '10 credits, plus score and XP.' },
  { image: 'data-cache', name: 'DATA CACHE', text: 'Worth three cargo: 30 credits, plus score and XP.' },
  { image: 'fuel', name: 'FUEL', text: 'Restores 30 fuel. The run ends when the tank is empty.' },
  { image: 'asteroid', name: 'ASTEROID', text: 'Dodge it. A hit costs 25 hull.' },
  { image: 'mine', name: 'PROXIMITY MINE', text: 'Glows when you are close. A hit costs 50 fuel.' },
  { image: 'debris', name: 'SPACE DEBRIS', text: 'Fast and light. A hit costs 12 fuel and knocks you off course.' },
  { image: 'power-shield', name: 'SHIELD', text: `No damage from any hit for ${POWER_UP_SECONDS.Shield} seconds.` },
  { image: 'power-magnet', name: 'MAGNET', text: `Pulls nearby cargo, fuel, and power-ups to your ship for ${POWER_UP_SECONDS.Magnet} seconds.` },
  { image: 'power-double', name: 'DOUBLE SCORE', text: `Doubles the credits from cargo for ${POWER_UP_SECONDS['Double Score']} seconds.` },
  { image: 'power-slow', name: 'SLOW MOTION', text: `Slows everything around you for ${POWER_UP_SECONDS['Slow Motion']} seconds.` },
];

/** The signs at the top of a run. A phone has no room for the words beside them. */
const GAUGES = [
  { Icon: Shield, name: 'hull' },
  { Icon: Gauge, name: 'fuel' },
  { Icon: Medal, name: 'rank' },
  { Icon: Rocket, name: 'distance' },
  { Icon: Coins, name: 'credits' },
  { Icon: Trophy, name: 'score' },
];

export function GuideScreen() {
  return (
    <Panel title="PILOT MANUAL" exit="Exit Manual">
      <div className="manual-entry">
        <div className="manual-text manual-gauges">
          <strong>GAUGES:</strong>
          {GAUGES.map(({ Icon, name }) => <span key={name}><Icon size={18} aria-hidden /> {name}</span>)}
        </div>
      </div>
      {ENTRIES.map(({ image, name, text }) => (
        <div className="manual-entry" key={image}>
          <img src={spriteUrl(image)} alt="" width={64} height={64} className="manual-sprite" />
          <div className="manual-text"><strong>{name}:</strong> {text}</div>
        </div>
      ))}
      <p className="notice">
        Space Cargo Runner. <a href="https://github.com/Krrish41/space-cargo-runner" target="_blank" rel="noreferrer">Code on GitHub</a>
      </p>
    </Panel>
  );
}
