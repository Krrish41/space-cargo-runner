import { useStore } from '../store/useStore';
import { createOutput, fade, playBoom, playLaunch } from './effects';
import { Music } from './music';

type WebAudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

interface Device {
  context: AudioContext;
  output: AudioNode;
  music: Music;
}

/** Sound may only start inside a tap or a key press. Which of these events count differs: iPhones want `touchend` or `click`. */
const TAPS = ['pointerup', 'touchend', 'click', 'keydown'];

/** Effects and music of the game. Everything is generated, so there are no sound files to load. */
export class GameSound {
  private device?: Device;

  /**
   * Opening the sound device blocks the page for about 0.1 s, so it happens on the first tap and not during a run.
   * Later taps bring the sound back after a phone call or another app has taken it.
   */
  constructor() {
    for (const type of TAPS) window.addEventListener(type, this.open, { capture: true, passive: true });
  }

  private open = () => {
    const { soundEnabled, musicEnabled } = useStore.getState();
    if (soundEnabled || musicEnabled) this.resume();
  };

  tone(frequency: number, length: number, volume: number): void {
    const device = this.forEffects();
    if (device) fade(device.context, device.output, { at: device.context.currentTime, frequency, length, attack: 0.008, volume, type: 'triangle' });
  }

  launch(): void {
    const device = this.forEffects();
    if (device) playLaunch(device.context, device.output);
  }

  /** From a bump (0) to the end of the ship (1). */
  boom(size: number): void {
    const device = this.forEffects();
    if (device) playBoom(device.context, device.output, size);
  }

  /** Call it in every picture while the music plays. The energy goes from 0 to 1. */
  playMusic(energy: number): void {
    this.resume()?.music.play(energy);
  }

  stopMusic(): void {
    this.device?.music.stop();
  }

  /** A new run begins with a new part of the piece. */
  nextMusic(): void {
    this.device?.music.toNextSection();
  }

  destroy(): void {
    for (const type of TAPS) window.removeEventListener(type, this.open, { capture: true });
    void this.device?.context.close();
    this.device = undefined;
  }

  private forEffects(): Device | undefined {
    return useStore.getState().soundEnabled ? this.resume() : undefined;
  }

  private resume(): Device | undefined {
    if (!this.device) {
      const Context = window.AudioContext || (window as WebAudioWindow).webkitAudioContext;
      if (!Context) return undefined;
      const context = new Context();
      const output = createOutput(context);
      this.device = { context, output, music: new Music(context, output) };
    }
    // It can also be "interrupted" on an iPhone. If the browser still refuses, the next tap asks again.
    const { context } = this.device;
    if (context.state !== 'running') context.resume().catch(() => undefined);
    return this.device;
  }
}
