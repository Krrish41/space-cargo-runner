import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import { useStore } from '../store/useStore';
import { MainScene } from './scenes/MainScene';
import { Preloader } from './scenes/Preloader';

/** Canvas pixels per window pixel. Above 2 nobody sees a difference, and the phone would only work harder. */
const sharpness = () => Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);

/** The canvas behind the cockpit. Loaded on demand because Phaser is the largest part of the app. */
export default function PhaserGame() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = container.current!;
    /** Size of the canvas in its own pixels. `zoom` takes it back to the size of the window. */
    const size = () => {
      const pixels = sharpness();
      return { width: Math.round(box.clientWidth * pixels) || 1, height: Math.round(box.clientHeight * pixels) || 1, zoom: 1 / pixels };
    };
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: box,
      backgroundColor: '#050814',
      banner: false,
      // One texture per batch is one graphics program. Phaser would build another one, in the
      // middle of a run, for every number of textures it meets.
      render: { maxTextures: 1, mipmapFilter: 'LINEAR_MIPMAP_LINEAR' },
      scale: { mode: Phaser.Scale.NONE, ...size() },
      // After a start and after every return to the window, the smoothing counts at most 17 ms for each of
      // 120 frames: slow motion for seconds on a phone that draws 30 a second. MainScene has its own limit.
      fps: { smoothStep: false },
      scene: [Preloader, MainScene],
    });

    const observer = new ResizeObserver(() => {
      const { width, height, zoom } = size();
      const { scale } = game;
      if (!game.isBooted || (scale.width === width && scale.height === height)) return;
      scale.zoom = zoom;
      scale.resize(width, height);
    });
    observer.observe(box);

    // Only in the build used by the browser tests (see docs/testing.md).
    if (import.meta.env.VITE_E2E === '1') Object.assign(window, { __scr: { game, store: useStore } });
    return () => {
      observer.disconnect();
      game.destroy(true);
    };
  }, []);

  return <div id="phaser-container" ref={container} />;
}