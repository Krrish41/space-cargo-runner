import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lookOf, wornPaint } from '../lib/paints';
import { useStore } from '../store/useStore';
import type { GameScreen } from '../store/useStore';
import './dock.css';
import hangarTall from './hangar-tall.webp';
import hangarWide from './hangar-wide.webp';
import { DockRenderer } from './renderer';
import type { Box, Plate } from './renderer';
import shipPicture from './ship.webp';
import { drawSign } from './sign';

const IN_FLIGHT: GameScreen[] = ['PLAYING', 'PAUSED', 'GAME_OVER'];
/** Below this, the letters are too small to look like tubes, and the plain heading is easier to read. */
const SMALLEST_SIGN_PX = 24;

const stillWanted = window.matchMedia('(prefers-reduced-motion: reduce)');
const tallWindow = () => window.innerWidth / window.innerHeight < 0.8;
const boxOf = (part: Element | null): Box | null => part && (({ x, y, width, height }) => ({ x, y, width, height }))(part.getBoundingClientRect());

async function load(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

async function loadPlate(tall: boolean): Promise<Plate> {
  return tall
    ? { image: await load(hangarTall), gate: [0.5, 0.5], gateHalf: [0.265, 0.118], floor: 0.622, scale: 1.35, gateAt: 0.37 }
    : { image: await load(hangarWide), gate: [0.5, 0.47], gateHalf: [0.158, 0.226], floor: 0.695, scale: 1.07, gateAt: 0.44 };
}

/** Resolves when nobody is flying. Preparing the scene would stop a run for a moment. */
function whenDocked(): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (IN_FLIGHT.includes(useStore.getState().gameState)) return;
      stopLooking();
      resolve();
    };
    const stopLooking = useStore.subscribe(look);
    look();
  });
}

/**
 * The hangar behind the menu. A screen says with `data-dock="ship"` and `data-dock="title"` where
 * the ship and the name belong, and the scene draws them there. Without WebGL, or on a computer
 * that is too slow for it, the pictures stay as they are and the heading shows itself.
 */
export function Dock() {
  const screen = useStore((state) => state.gameState);
  const paint = useStore((state) => lookOf(state.paintPreview) ?? wornPaint(state.user));
  const skinColor = useStore((state) => state.shipSkins.find(({ id }) => id === state.selectedSkinId)?.color ?? '#00ffcc');
  const color = paint?.glow ?? skinColor;
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<DockRenderer | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [shipAt, setShipAt] = useState<Box | null>(null);
  const flying = IN_FLIGHT.includes(screen);

  // Leaving the menu for a run is the launch. It is only a picture: the run has started already.
  const [lastFlying, setLastFlying] = useState(flying);
  if (flying !== lastFlying) {
    setLastFlying(flying);
    setLeaving(flying && !stillWanted.matches);
  }

  useEffect(() => {
    let closed = false;
    let renderer: DockRenderer | null = null;
    let tall = tallWindow();
    const giveUp = () => {
      renderer?.destroy();
      renderer = null;
      scene.current = null;
      setDrawn(false);
    };
    const onResize = () => {
      if (tall === tallWindow()) return;
      tall = tallWindow();
      void loadPlate(tall).then((plate) => renderer?.usePlate(plate), () => undefined);
    };
    const onMove = ({ clientX, clientY, pointerType }: PointerEvent) => {
      if (pointerType !== 'touch') renderer?.point((clientX / window.innerWidth) * 2 - 1, (clientY / window.innerHeight) * 2 - 1);
    };
    void Promise.all([loadPlate(tall), load(shipPicture), document.fonts.load('900 40px Orbitron')]).then(async ([firstPlate, ship]) => {
      const wasTall = tall;
      await whenDocked();
      const plate = tall === wasTall ? firstPlate : await loadPlate(tall);
      if (closed || !canvas.current) return;
      renderer = new DockRenderer(canvas.current, plate, ship, stillWanted.matches, giveUp);
      scene.current = renderer;
      setDrawn(true);
    }).catch(() => {
      // The pictures below the canvas are the scene then.
    });
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onMove);
    return () => {
      closed = true;
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onMove);
      renderer?.destroy();
      scene.current = null;
    };
  }, []);

  // The screen decides where things are, so it is measured whenever it could have changed.
  useLayoutEffect(() => {
    if (flying) return;
    const measure = () => {
      const shipSlot = document.querySelector('[data-dock="ship"]');
      const heading = document.querySelector<HTMLElement>('[data-dock="title"]');
      const hasSign = heading !== null && parseFloat(getComputedStyle(heading).fontSize) >= SMALLEST_SIGN_PX;
      heading?.classList.toggle('drawn-in-dock', drawn && hasSign);
      setShipAt(boxOf(shipSlot));
      scene.current?.show({
        ship: boxOf(shipSlot),
        title: hasSign ? drawSign(heading) : null,
        color,
        paint,
        dim: screen === 'MENU' ? 0 : screen === 'HANGAR' ? 0.12 : 0.62,
      });
    };
    measure();
    void document.fonts.load('900 40px Orbitron').then(measure, () => undefined);
    const observer = new ResizeObserver(measure);
    for (const part of document.querySelectorAll('.center-stage, [data-dock]')) observer.observe(part);
    window.addEventListener('scroll', measure, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', measure, { capture: true });
    };
  }, [screen, flying, color, paint, drawn]);

  useEffect(() => {
    const renderer = scene.current;
    if (!leaving) {
      if (flying) renderer?.stop();
      return;
    }
    if (renderer) renderer.launch(() => setLeaving(false));
    // The still pictures only fade away.
    const timer = setTimeout(() => setLeaving(false), renderer ? 2500 : 450);
    return () => clearTimeout(timer);
  }, [leaving, flying]);

  const state = !flying ? 'docked' : leaving ? 'leaving' : 'gone';
  return (
    <div className={`dock dock-${state} ${drawn ? 'dock-drawn' : ''} ${screen === 'MENU' || screen === 'HANGAR' ? '' : 'dock-dimmed'}`} aria-hidden="true">
      <picture>
        <source media="(max-aspect-ratio: 4/5)" srcSet={hangarTall} />
        <img className="dock-plate" src={hangarWide} alt="" />
      </picture>
      {shipAt && <img className="dock-ship" src={shipPicture} alt="" style={{ left: shipAt.x, top: shipAt.y, width: shipAt.width, height: shipAt.height }} />}
      <canvas ref={canvas} />
    </div>
  );
}
