import { expect, test } from 'vitest';
import { BAR, BARS_PER_SECTION, notesOf } from '../src/game/music';

const BARS = Array.from({ length: 36 * BARS_PER_SECTION }, (_, bar) => bar);
const D_MAJOR = [2, 4, 6, 7, 9, 11, 1];

test('every note belongs to the key and starts inside its bar', () => {
  for (const bar of BARS) {
    for (const { midi, at, length } of notesOf(bar, 1)) {
      expect(D_MAJOR).toContain(midi % 12);
      expect(at).toBeLessThan(BAR);
      expect(length).toBeGreaterThan(0);
    }
  }
});

test('the melody never plays two notes at once, and rests in some sections', () => {
  const sung = new Set<number>();
  for (const bar of BARS) {
    const melody = notesOf(bar, 0).filter(({ part }) => part === 'melody');
    melody.forEach(({ at, length }, i) => expect(at + length).toBeLessThanOrEqual((melody[i + 1]?.at ?? BAR) + 1e-9));
    if (melody.length > 0) sung.add(Math.floor(bar / BARS_PER_SECTION));
  }
  expect(sung.size).toBe((36 * 7) / 9);
});

test('a section comes back with another pulse, so nine sections in a row are all different', () => {
  const sections = Array.from({ length: 36 + 8 }, (_, section) => JSON.stringify(
    Array.from({ length: BARS_PER_SECTION }, (_, bar) => notesOf(section * BARS_PER_SECTION + bar, 1)),
  ));
  for (let first = 0; first < 36; first += 1) expect(new Set(sections.slice(first, first + 9)).size).toBe(9);
});

test('the pulse gets faster with the energy of the run', () => {
  const pulses = (energy: number) => notesOf(0, energy).filter(({ part }) => part === 'pulse').length;
  expect([pulses(0), pulses(1)]).toEqual([4, 8]);
});
