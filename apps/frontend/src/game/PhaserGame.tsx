import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import { useStore } from '../store/useStore';
import { MainScene } from './scenes/MainScene';
import { Preloader } from './scenes/Preloader';

/** The canvas behind the cockpit. Loaded on demand because Phaser is the largest part of the app. */
export default function PhaserGame() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container.current ?? undefined,
      backgroundColor: '#0a0a2a',
      banner: false,
      scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
      physics: { default: 'arcade' },
      scene: [Preloader, MainScene],
    });
    // Only in the build used by the browser tests (see docs/testing.md).
    if (import.meta.env.VITE_E2E === '1') Object.assign(window, { __scr: { game, store: useStore } });
    return () => game.destroy(true);
  }, []);

  return <div id="phaser-container" ref={container} />;
}
