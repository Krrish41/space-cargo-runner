import { useStore } from '../store/useStore';

type WebAudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

/** Sound may only start inside a tap or a key press. Which of these events count differs: iPhones want `touchend` or `click`. */
const TAPS = ['pointerup', 'touchend', 'click', 'keydown'];

/** Short synth tones and the engine hum. Everything is generated, so there are no sound files to load. */
export class GameSound {
  private context?: AudioContext;
  private hum?: { oscillator: OscillatorNode; vibrato: OscillatorNode; gain: GainNode };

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

  tone(frequency: number, duration: number, type: OscillatorType, volume: number): void {
    if (!useStore.getState().soundEnabled) return;
    const context = this.resume();
    if (!context) return;

    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, context.currentTime);
    gain.gain.setValueAtTime(volume, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + duration);
  }

  startMusic(): void {
    if (this.hum) return;
    const context = this.resume();
    if (!context) return;

    const oscillator = context.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.setValueAtTime(55, context.currentTime);

    const vibrato = context.createOscillator();
    vibrato.frequency.setValueAtTime(4, context.currentTime);
    const depth = context.createGain();
    depth.gain.setValueAtTime(2, context.currentTime);
    vibrato.connect(depth).connect(oscillator.frequency);

    const gain = context.createGain();
    gain.gain.setValueAtTime(0.018, context.currentTime);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    vibrato.start();
    this.hum = { oscillator, vibrato, gain };
  }

  stopMusic(): void {
    if (!this.hum) return;
    this.hum.oscillator.stop();
    this.hum.vibrato.stop();
    this.hum.gain.disconnect();
    this.hum = undefined;
  }

  destroy(): void {
    for (const type of TAPS) window.removeEventListener(type, this.open, { capture: true });
    this.stopMusic();
    void this.context?.close();
    this.context = undefined;
  }

  private resume(): AudioContext | undefined {
    if (!this.context) {
      const Context = window.AudioContext || (window as WebAudioWindow).webkitAudioContext;
      if (!Context) return undefined;
      this.context = new Context();
    }
    // It can also be "interrupted" on an iPhone. If the browser still refuses, the next tap asks again.
    if (this.context.state !== 'running') this.context.resume().catch(() => undefined);
    return this.context;
  }
}
