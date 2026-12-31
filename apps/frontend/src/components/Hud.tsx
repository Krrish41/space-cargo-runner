import type { ReactNode } from 'react';
import { Coins, Gauge, Magnet, Medal, Music, Music2, Pause, Play, Rocket, Shield, Timer, Trophy, Volume2, VolumeX } from 'lucide-react';
import { pilotRank } from 'shared';
import type { PowerUpKind } from 'shared';
import { selectScore, useStore } from '../store/useStore';

const POWER_UP_ICONS: Record<PowerUpKind, typeof Shield> = {
  Shield,
  Magnet,
  'Slow Motion': Gauge,
  'Double Score': Timer,
};

/** The bar always takes its space on wide screens, so the panels below do not jump. */
export function Hud({ visible }: { visible: boolean }) {
  return (
    <div className="hud-cockpit">
      <div className="hud-top-container">
        <div className="hud-cluster">
          {visible && (
            <div className="hud-bars">
              <HullBar />
              <FuelBar />
              <RankBar />
            </div>
          )}
        </div>
        {visible && (
          <div className="hud-dashboard-center">
            <Distance />
            <Credits />
            <Score />
            <PowerUp />
          </div>
        )}
      </div>
    </div>
  );
}

interface BarProps {
  icon: ReactNode;
  name: string;
  kind: 'hull' | 'fuel' | 'rank';
  now: ReactNode;
  percent: number;
  low?: boolean;
}

function Bar({ icon, name, kind, now, percent, low = false }: BarProps) {
  return (
    <div className={`hud-item hud-bar hud-bar-${kind} ${low ? 'status-warning' : ''}`}>
      <div className="hud-label-container">
        <span className="hud-bar-name">
          {icon}
          <span className="hide-on-mobile">{name}</span>
        </span>
        <span className={`hud-bar-text ${low ? 'status-warning-text' : ''}`}>{now}</span>
      </div>
      <div className="hud-bar-track">
        <div className="hud-bar-fill" style={{ transform: `scaleX(${percent / 100})` }} />
      </div>
    </div>
  );
}

function HullBar() {
  const health = useStore((state) => state.health);
  const max = useStore((state) => state.maxHealth);
  return <Bar icon={<Shield size={14} />} name="HULL" kind="hull" now={<>{health}<span className="hud-bar-max">/{max} HP</span></>} percent={(health / max) * 100} low={health <= max * 0.25} />;
}

function FuelBar() {
  const fuel = useStore((state) => Math.ceil(state.fuel));
  const max = useStore((state) => state.maxFuel);
  return <Bar icon={<Gauge size={14} />} name="FUEL" kind="fuel" now={<>{fuel}<span className="hud-bar-max">/{max} EU</span></>} percent={(fuel / max) * 100} low={fuel <= max * 0.25} />;
}

function RankBar() {
  const { level, progress } = pilotRank(useStore((state) => state.user.xp));
  return <Bar icon={<Medal size={14} />} name="RANK" kind="rank" now={`LVL ${level}`} percent={progress} />;
}

function Distance() {
  const distance = useStore((state) => state.distance);
  return (
    <div className="hud-item hud-mini-stat">
      <Rocket size={14} />
      <span className="stat-value">{distance}m</span>
    </div>
  );
}

function Credits() {
  const coins = useStore((state) => state.coinsCollected);
  return (
    <div className="hud-item hud-mini-stat">
      <Coins size={14} />
      <span className="stat-value">{coins}</span>
    </div>
  );
}

function Score() {
  const score = useStore(selectScore);
  const cargo = useStore((state) => state.cargoCollected);
  return (
    <div className="hud-item hud-mini-stat">
      <Trophy size={14} />
      {/* A new key restarts the pop animation on every pickup. */}
      <strong key={cargo} className={`stat-value ${cargo > 0 ? 'score-pop' : ''}`}>{score}</strong>
    </div>
  );
}

function PowerUp() {
  const active = useStore((state) => state.activePowerUp);
  if (!active) return null;
  const Icon = POWER_UP_ICONS[active.type];
  return (
    <div className="powerup-pill">
      <Icon size={18} />
      <span>{active.type}</span>
      <strong>{active.secondsLeft}s</strong>
    </div>
  );
}

export function QuickControls() {
  const paused = useStore((state) => state.gameState === 'PAUSED');
  const sound = useStore((state) => state.soundEnabled);
  const music = useStore((state) => state.musicEnabled);
  const { togglePause, toggleSound, toggleMusic } = useStore.getState();

  return (
    <div className="quick-controls console-interactive">
      <IconButton label={paused ? 'Resume' : 'Pause'} onClick={togglePause}>{paused ? <Play size={18} /> : <Pause size={18} />}</IconButton>
      <IconButton label={sound ? 'Sound off' : 'Sound on'} onClick={toggleSound}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</IconButton>
      <IconButton label={music ? 'Music off' : 'Music on'} onClick={toggleMusic}>{music ? <Music2 size={18} /> : <Music size={18} />}</IconButton>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button className="icon-btn" title={label} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}
