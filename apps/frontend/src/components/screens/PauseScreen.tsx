import { Music, Music2, Play, Volume2, VolumeX } from 'lucide-react';
import { formatTime } from '../../lib/format';
import { selectScore, useStore } from '../../store/useStore';

export function PauseScreen() {
  const score = useStore(selectScore);
  const distance = useStore((state) => state.distance);
  const time = useStore((state) => state.timeSurvived);
  const sound = useStore((state) => state.soundEnabled);
  const music = useStore((state) => state.musicEnabled);
  const { setGameState, toggleSound, toggleMusic } = useStore.getState();

  return (
    <div className="crt-panel pause-panel">
      <h2 className="title">PAUSED</h2>
      <div className="pause-stats">
        <span>Score <strong>{score}</strong></span>
        <span>Time <strong>{formatTime(time)}</strong></span>
        <span>Distance <strong>{distance}m</strong></span>
      </div>
      <div className="button-row">
        <button className="physical-btn" aria-pressed={sound} onClick={toggleSound}>{sound ? <Volume2 size={18} /> : <VolumeX size={18} />} Sound</button>
        <button className="physical-btn" aria-pressed={music} onClick={toggleMusic}>{music ? <Music2 size={18} /> : <Music size={18} />} Music</button>
      </div>
      <div className="button-row">
        <button className="physical-btn" onClick={() => setGameState('MENU')}>Abort Run</button>
        <button className="physical-btn primary" onClick={() => setGameState('PLAYING')}><Play size={20} /> Resume</button>
      </div>
    </div>
  );
}
