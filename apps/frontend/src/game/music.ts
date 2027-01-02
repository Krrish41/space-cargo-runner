import { fade } from './effects';

/** Beats per minute, four of them in a bar. */
const TEMPO = 66;
const BEAT = 60 / TEMPO;
export const BAR = 4 * BEAT;
export const BARS_PER_SECTION = 8;

/** Notes are MIDI numbers: 62 is the D above middle C, and 12 steps are an octave. The piece is in D major. */
interface Section {
  /** For each bar the bass, then the four notes of the chord from low to high. */
  chords: [number, number, number, number, number][];
  /** For each bar: on which beat a note starts, which one, and how many beats it lasts. */
  melodies: [number, number, number][][][];
}

const HOME: Section = {
  chords: [
    [38, 57, 61, 64, 66], [47, 54, 59, 62, 66], [43, 57, 59, 62, 66], [45, 57, 59, 62, 64],
    [38, 57, 61, 64, 66], [42, 57, 61, 64, 66], [43, 55, 59, 62, 66], [45, 57, 59, 64, 66],
  ],
  melodies: [
    [
      [[0, 78, 3], [3, 76, 1]], [[0, 74, 2], [2, 71, 2]], [[0, 69, 1], [1, 71, 1], [2, 74, 2]], [[0, 76, 4]],
      [[0, 78, 2], [2, 81, 2]], [[0, 76, 1.5], [1.5, 73, 2.5]], [[0, 74, 1], [1, 71, 1], [2, 69, 2]], [[0, 71, 1], [1, 69, 3]],
    ],
    [
      [[1, 69, 1], [2, 74, 1], [3, 78, 1]], [[0, 74, 3]], [[0, 71, 2], [2, 69, 2]], [[1, 71, 1], [2, 76, 2]],
      [[0, 78, 3], [3, 76, 1]], [[0, 73, 4]], [[0, 74, 2], [2, 78, 2]], [[0, 76, 4]],
    ],
  ],
};

const AWAY: Section = {
  chords: [
    [40, 55, 59, 62, 66], [45, 57, 61, 64, 66], [42, 57, 61, 64, 66], [47, 57, 59, 62, 66],
    [40, 55, 59, 62, 66], [43, 57, 59, 62, 66], [45, 57, 59, 62, 66], [45, 57, 59, 62, 64],
  ],
  melodies: [
    [
      [[0, 69, 2], [2, 71, 2]], [[0, 73, 3], [3, 71, 1]], [[0, 69, 4]], [[2, 66, 1], [3, 69, 1]],
      [[0, 71, 2], [2, 74, 2]], [[0, 78, 1], [1, 76, 1], [2, 74, 2]], [[0, 74, 1.5], [1.5, 71, 2.5]], [[0, 76, 3]],
    ],
  ],
};

const HIGH: Section = {
  chords: [
    [43, 57, 59, 62, 66], [42, 57, 62, 64, 66], [40, 55, 59, 62, 66], [47, 57, 59, 62, 66],
    [43, 57, 59, 62, 66], [42, 57, 62, 64, 66], [45, 57, 59, 62, 64], [45, 57, 61, 64, 69],
  ],
  melodies: [
    [
      [[2, 74, 2]], [[0, 78, 4]], [[0, 76, 2], [2, 71, 2]], [[0, 74, 4]],
      [[2, 71, 1], [3, 74, 1]], [[0, 81, 3], [3, 78, 1]], [[0, 76, 4]], [[0, 73, 2], [2, 76, 2]],
    ],
  ],
};

/** Which melody each section has. Without one, only chords and pulse play, so that the ear can rest. */
const FORM: [Section, number | null][] = [
  [HOME, 0], [AWAY, 0], [HOME, 1], [HIGH, 0], [AWAY, 0], [HOME, null], [HIGH, 0], [HOME, 0], [AWAY, null],
];

/** The pulse: which note of the chord each of the eight steps of a bar plays. They change with each section, so that a melody comes back with another pulse. */
const PULSES = [
  [0, 2, 1, 3, 2, 1, 3, 2],
  [0, 1, 2, 3, 2, 3, 1, 2],
  [3, 1, 2, 0, 3, 2, 1, 2],
  [1, 3, 0, 2, 1, 2, 3, 2],
];

export interface Note {
  part: 'bass' | 'chord' | 'pulse' | 'melody';
  /** Seconds from the beginning of the bar. */
  at: number;
  midi: number;
  length: number;
}

/** All notes of one bar. The energy goes from 0 at the start of a run to 1: the pulse gets twice as fast, and the bass moves. */
export function notesOf(bar: number, energy: number): Note[] {
  const section = Math.floor(bar / BARS_PER_SECTION);
  const inSection = bar % BARS_PER_SECTION;
  const [{ chords, melodies }, melody] = FORM[section % FORM.length];
  const [bass, ...chord] = chords[inSection];

  const notes: Note[] = chord.map((midi) => ({ part: 'chord', at: 0, midi, length: BAR }));
  notes.push({ part: 'bass', at: 0, midi: bass, length: energy > 0.6 ? 2.4 * BEAT : BAR });
  if (energy > 0.6) notes.push({ part: 'bass', at: 2.5 * BEAT, midi: bass + 12, length: 1.5 * BEAT });

  PULSES[section % PULSES.length].forEach((step, i) => {
    if (i % 2 === 1 && energy < 0.3) return;
    notes.push({ part: 'pulse', at: (i * BEAT) / 2, midi: chord[step] + 12, length: 1.2 });
  });
  if (melody !== null) {
    for (const [beat, midi, beats] of melodies[melody][inSection]) notes.push({ part: 'melody', at: beat * BEAT, midi, length: beats * BEAT });
  }
  return notes;
}

const pitch = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** How loud each part is. Together they stay clearly below the effects. */
const LEVEL = { chord: 0.0062, bass: 0.024, pulse: 0.01, melody: 0.016 };
const FADE_IN = 1.5;
const FADE_OUT = 0.4;
/** A bar is handed to the browser this long before it sounds, so that a slow picture does not make the music stumble. */
const AHEAD = 0.8;

/** Plays the piece bar by bar. A stop keeps the place, and the next start goes on there. */
export class Music {
  private bar = 0;
  private nextBarAt = 0;
  private started: { bus: GainNode; chords: BiquadFilterNode; solo: GainNode; voices: { oscillator: OscillatorNode; ends: number }[] } | null = null;
  private context: BaseAudioContext;
  private out: AudioNode;

  constructor(context: BaseAudioContext, out: AudioNode) {
    this.context = context;
    this.out = out;
  }

  /** Call it again and again while the music plays. It adds what comes next. */
  play(energy: number): void {
    const now = this.context.currentTime;
    if (!this.started) {
      this.start();
      this.nextBarAt = now + 0.05;
    }
    while (this.nextBarAt < now + AHEAD) {
      this.nextBarAt = Math.max(this.nextBarAt, now + 0.02);
      this.add(notesOf(this.bar, energy), this.nextBarAt, energy);
      this.nextBarAt += BAR;
      this.bar += 1;
    }
  }

  stop(): void {
    if (!this.started) return;
    const { bus, voices } = this.started;
    const now = this.context.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + FADE_OUT);
    for (const { oscillator, ends } of voices) if (ends > now) oscillator.stop(now + FADE_OUT);
    setTimeout(() => bus.disconnect(), 2000 * FADE_OUT); // the echo would go on without end
    // A bar that had only been handed over was not heard yet.
    if (this.nextBarAt - BAR > now) this.bar -= 1;
    this.started = null;
  }

  /** The next run begins with the next section, not in the middle of a phrase. */
  toNextSection(): void {
    this.bar = Math.ceil(this.bar / BARS_PER_SECTION) * BARS_PER_SECTION;
  }

  private start(): void {
    const { context } = this;
    const now = context.currentTime;
    const bus = context.createGain();
    bus.gain.setValueAtTime(0, now);
    bus.gain.linearRampToValueAtTime(1, now + FADE_IN);
    bus.connect(this.out);

    const chords = context.createBiquadFilter();
    chords.type = 'lowpass';
    chords.frequency.setValueAtTime(700, now);
    chords.connect(bus);

    // Melody and pulse come back softly, like in a large hall.
    const solo = context.createGain();
    const echo = context.createDelay(1);
    echo.delayTime.setValueAtTime(0.75 * BEAT, now);
    const darker = context.createBiquadFilter();
    darker.type = 'lowpass';
    darker.frequency.setValueAtTime(1600, now);
    const again = context.createGain();
    again.gain.setValueAtTime(0.38, now);
    solo.connect(bus);
    solo.connect(echo).connect(darker).connect(again).connect(echo);
    again.connect(bus);
    this.started = { bus, chords, solo, voices: [] };
  }

  private add(notes: Note[], barAt: number, energy: number): void {
    const { context, started } = this;
    if (!started) return;
    const now = context.currentTime;
    started.voices = started.voices.filter(({ ends }) => ends > now);
    started.chords.frequency.linearRampToValueAtTime(700 + 700 * energy, barAt + BAR);

    for (const { part, at, midi, length } of notes) {
      const start = barAt + at;
      const volume = LEVEL[part];
      if (part === 'chord') {
        // Two strings a little apart, which is what makes the chord wide.
        for (const cents of [-4, 4]) this.hold(pitch(midi + cents / 100), start, length, volume, started.chords);
        continue;
      }
      const ring = part === 'melody' ? length + 1.2 : length;
      const [attack, out] = part === 'bass' ? [0.09, started.bus] : [part === 'melody' ? 0.05 : 0.02, started.solo];
      const voice = { at: start, frequency: pitch(midi), length: ring, attack, volume };
      this.keep(fade(context, out, voice), start + ring);
      // The octave above gives a sine some colour. For the bass it is also what a phone can play.
      const octave = part === 'pulse' ? 0.12 : 0.25;
      this.keep(fade(context, out, { ...voice, frequency: 2 * voice.frequency, length: ring * 0.7, volume: volume * octave }), start + ring * 0.7);
    }
  }

  /** A note of the chord swells while the one before it fades. */
  private hold(frequency: number, at: number, length: number, volume: number, out: AudioNode): void {
    const { context } = this;
    const swell = 1.4;
    const oscillator = context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, at);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + swell);
    gain.gain.setValueAtTime(volume, at + length);
    gain.gain.linearRampToValueAtTime(0, at + length + swell);
    oscillator.connect(gain).connect(out);
    oscillator.start(at);
    oscillator.stop(at + length + swell);
    this.keep(oscillator, at + length + swell);
  }

  private keep(oscillator: OscillatorNode, ends: number): void {
    this.started?.voices.push({ oscillator, ends });
  }
}
