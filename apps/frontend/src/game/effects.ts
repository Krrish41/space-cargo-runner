/** Everything one hears is made of tones. No noise and no raw edges: each tone swells and fades. */
export interface Voice {
  at: number;
  frequency: number;
  /** Where the pitch glides to until the tone ends. */
  glide?: number;
  length: number;
  attack: number;
  volume: number;
  type?: OscillatorType;
}

/** One tone that fades from its loudest moment until it is silent. */
export function fade(context: BaseAudioContext, out: AudioNode, { at, frequency, glide, length, attack, volume, type = 'sine' }: Voice): OscillatorNode {
  const oscillator = context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  if (glide) oscillator.frequency.exponentialRampToValueAtTime(glide, at + length);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(volume, at + attack);
  gain.gain.exponentialRampToValueAtTime(volume / 1000, at + length);
  oscillator.connect(gain).connect(out);
  oscillator.start(at);
  oscillator.stop(at + length);
  return oscillator;
}

/** Keeps many sounds at once from distorting. */
export function createOutput(context: BaseAudioContext): AudioNode {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-10, context.currentTime);
  limiter.knee.setValueAtTime(6, context.currentTime);
  limiter.ratio.setValueAtTime(20, context.currentTime);
  limiter.attack.setValueAtTime(0.002, context.currentTime);
  limiter.release.setValueAtTime(0.2, context.currentTime);
  // A browser's compressor makes everything louder by itself. This takes it back.
  const level = context.createGain();
  level.gain.setValueAtTime(0.55, context.currentTime);
  limiter.connect(level).connect(context.destination);
  return limiter;
}

/** The engines at the start: a chord that rises, and settles while the ship flies on. */
export function playLaunch(context: BaseAudioContext, out: AudioNode): void {
  const at = context.currentTime;
  for (const [frequency, volume] of [[73.4, 0.2], [110, 0.14], [146.8, 0.1], [220, 0.05]]) {
    fade(context, out, { at, frequency: frequency / 2, glide: frequency, length: 1.5, attack: 0.5, volume });
  }
}

/** A deep, soft boom. The size goes from a bump (0) to the end of the ship (1). */
export function playBoom(context: BaseAudioContext, out: AudioNode, size: number): void {
  const at = context.currentTime;
  const length = 0.45 + 1.05 * size;
  const volume = 0.22 + 0.2 * size;
  fade(context, out, { at, frequency: 130, glide: 36, length, attack: 0.012, volume });
  // Small speakers cannot play the deep tone. They let these two be heard.
  fade(context, out, { at, frequency: 260, glide: 62, length: length * 0.7, attack: 0.01, volume: volume * 0.45 });
  fade(context, out, { at, frequency: 392, glide: 98, length: length * 0.4, attack: 0.01, volume: volume * 0.2, type: 'triangle' });
}
