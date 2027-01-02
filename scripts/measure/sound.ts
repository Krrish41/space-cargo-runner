/**
 * Listens to the music and the effects with numbers: `npm run measure:sound`. Needs Edge (Windows) or Chrome.
 *
 * A browser renders them with the code of the game, faster than in real time. The sounds are also saved as WAV files
 * in `test-results/sound`, for ears.
 */
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import ts from 'typescript';
import type * as Effects from '../../apps/frontend/src/game/effects';
import type * as Piece from '../../apps/frontend/src/game/music';
import { report, today } from './report';

const PAGES = 'http://measure.invalid/';
const RATE = 44_100;
const FOLDER = 'test-results/sound';
/** The whole form of the piece has nine sections of eight bars. Ten show that it goes on without a step. */
const SECTIONS = 10;

/** Runs in the page. The energy rises as in a run of a minute and a half, then stays. */
async function render([pages, name, seconds, rate]: [string, string, number, number]): Promise<string> {
  const { createOutput, playBoom, playLaunch, fade } = await import(`${pages}apps/frontend/src/game/effects`) as typeof Effects;
  const { Music } = await import(`${pages}apps/frontend/src/game/music`) as typeof Piece;
  const context = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
  const out = createOutput(context);
  if (name.startsWith('music')) {
    const music = new Music(context, out);
    const end = name === 'music, paused' ? 8 : seconds;
    music.play(0);
    for (let at = 0.4; at < end; at += 0.5) void context.suspend(at).then(() => { music.play(Math.min(1, at / 90)); return context.resume(); });
    if (end < seconds) void context.suspend(end).then(() => { music.stop(); return context.resume(); });
  }
  // The limiter holds back what comes in its first moments. In the game it has been running since the first tap.
  void context.suspend(0.5).then(() => {
    if (name === 'start') playLaunch(context, out);
    if (name === 'bump') playBoom(context, out, 0);
    if (name === 'crash') playBoom(context, out, 1);
    if (name === 'cargo') fade(context, out, { at: context.currentTime, frequency: 587.3, length: 0.22, attack: 0.008, volume: 0.13, type: 'triangle' });
    return context.resume();
  });
  const bytes = new Uint8Array((await context.startRendering()).getChannelData(0).buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(text);
}

const decibels = (value: number) => 20 * Math.log10(Math.max(value, 1e-9));

/** The share of each frequency in 8192 samples, with a window that hides the cut edges. */
function spectrum(samples: Float32Array, from: number): Float64Array {
  const size = 8192;
  const real = new Float64Array(size);
  const imaginary = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    let mirrored = 0;
    for (let bit = 0; bit < 13; bit += 1) if (i & (1 << bit)) mirrored |= 4096 >> bit;
    real[mirrored] = (samples[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  }
  for (let half = 1; half < size; half *= 2) {
    for (let i = 0; i < size; i += 2 * half) {
      for (let k = 0; k < half; k += 1) {
        const angle = (-Math.PI * k) / half;
        const [a, b] = [i + k, i + k + half];
        const re = real[b] * Math.cos(angle) - imaginary[b] * Math.sin(angle);
        const im = real[b] * Math.sin(angle) + imaginary[b] * Math.cos(angle);
        [real[b], imaginary[b]] = [real[a] - re, imaginary[a] - im];
        [real[a], imaginary[a]] = [real[a] + re, imaginary[a] + im];
      }
    }
  }
  return real.slice(0, size / 2).map((re, i) => re * re + imaginary[i] * imaginary[i]);
}

/**
 * `flatness` tells noise from tones: it compares the geometric with the plain mean of the spectrum between 100 Hz and 8 kHz.
 * A pure tone comes out near 0. `high` is the share of the energy above 4 kHz, where hiss sits.
 */
function listen(samples: Float32Array) {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const hop = Math.round(RATE * 0.05);
  const loudness: number[] = [];
  for (let from = 0; from + hop <= samples.length; from += hop) {
    loudness.push(Math.sqrt(samples.subarray(from, from + hop).reduce((sum, sample) => sum + sample * sample, 0) / hop));
  }
  const sorted = [...loudness].sort((a, b) => a - b);
  const loudest = sorted[sorted.length - 1];
  let flatness = 0;
  let high = 0;
  let all = 0;
  for (let from = 0; from === 0 || from + 8192 <= samples.length; from += 8192) {
    const power = spectrum(samples, from);
    const total = power.reduce((sum, part) => sum + part, 0);
    all += total;
    high += power.subarray(Math.round((4000 * 8192) / RATE)).reduce((sum, part) => sum + part, 0);
    if (total < 1e-4 * loudest * loudest * 8192 * 8192) continue;
    const band = power.subarray(Math.round((100 * 8192) / RATE), Math.round((8000 * 8192) / RATE));
    const mean = band.reduce((sum, part) => sum + part, 0) / band.length;
    flatness = Math.max(flatness, Math.exp(band.reduce((sum, part) => sum + Math.log(part + 1e-20), 0) / band.length) / mean);
  }
  // A click is a step that the sound around it does not explain: the second difference shows it.
  let step = 0;
  for (let i = 2; i < samples.length; i += 1) step = Math.max(step, Math.abs(samples[i] - 2 * samples[i - 1] + samples[i - 2]));
  return { peak, loudest, usual: sorted[Math.floor(sorted.length * 0.95)], flatness, high: high / all, step, first: Math.abs(samples[0]), last: Math.abs(samples[samples.length - 1]), loudness };
}

function saveWav(file: string, samples: Float32Array) {
  const wav = Buffer.alloc(44 + 2 * samples.length);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + 2 * samples.length, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(2 * RATE, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(2 * samples.length, 40);
  samples.forEach((sample, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), 44 + 2 * i));
  fs.writeFileSync(file, wav);
}

async function main() {
  const { BAR, BARS_PER_SECTION } = await import('../../apps/frontend/src/game/music');
  const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
  const page = await browser.newPage();
  await page.route(`${PAGES}**`, (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!path) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Sound</title>' });
    const source = fs.readFileSync(`${path}.ts`, 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
    return route.fulfill({ contentType: 'text/javascript', body: outputText });
  });
  await page.goto(PAGES);

  const seconds = SECTIONS * BARS_PER_SECTION * BAR;
  const names: [string, string, number][] = [
    ['music', `Music, ${Math.round(seconds / 60)} minutes`, seconds], ['music, paused', 'Music, stopped after 8 s', 10],
    ['start', 'Start of the engine', 2.5], ['bump', 'A hit', 1.5], ['crash', 'The end of the ship', 2.5], ['cargo', 'Cargo picked up', 1],
  ];
  fs.mkdirSync(FOLDER, { recursive: true });
  const rows: string[] = [];
  const heard = new Map<string, ReturnType<typeof listen>>();
  for (const [name, label, length] of names) {
    const samples = new Float32Array(new Uint8Array(Buffer.from(await page.evaluate(render, [PAGES, name, length, RATE] as [string, string, number, number]), 'base64')).buffer);
    saveWav(`${FOLDER}/${name.replace(', ', '-')}.wav`, samples);
    const result = listen(samples);
    heard.set(name, result);
    rows.push(`| ${label} | ${decibels(result.peak).toFixed(1)} dB | ${decibels(result.loudest).toFixed(1)} dB | ${result.flatness.toFixed(4)} | ${(100 * result.high).toFixed(3)} % | ${result.step.toFixed(4)} |`);
    const ends = name !== 'music'; // its picture is cut off in the middle of the piece
    if (result.first > 1e-3 || (ends && result.last > 1e-3)) throw new Error(`${label} does not begin and end in silence: ${result.first}, ${result.last}`);
  }
  const hiss = listen(Float32Array.from({ length: 2 * RATE }, () => 0.1 * (2 * Math.random() - 1)));
  rows.push(`| For comparison: white noise | ${decibels(hiss.peak).toFixed(1)} dB | ${decibels(hiss.loudest).toFixed(1)} dB | ${hiss.flatness.toFixed(4)} | ${(100 * hiss.high).toFixed(3)} % | ${hiss.step.toFixed(4)} |`);
  const version = browser.version();
  await browser.close();

  const music = heard.get('music')!;
  const perSection = Array.from({ length: SECTIONS }, (_, i) => {
    const part = music.loudness.slice((i * music.loudness.length) / SECTIONS, ((i + 1) * music.loudness.length) / SECTIONS);
    return decibels(Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length)).toFixed(1);
  });
  const quieter = Math.min(...['start', 'bump', 'crash', 'cargo'].map((name) => decibels(heard.get(name)!.loudest) - decibels(music.usual)));
  report('sound', null, `
| Sound | Highest peak | Loudest 0.05 s | Noise | Above 4 kHz | Sharpest edge |
| :--- | ---: | ---: | ---: | ---: | ---: |
${rows.join('\n')}

0 dB is the loudest a computer can play. "Noise" says how evenly the sound fills the range from 100 Hz to 8 kHz: hiss comes out as in the last row, a pure tone near 0. "Sharpest edge" is the largest bend between three samples, and a click would stand out there. Nineteen of twenty moments of the music are quieter than ${decibels(music.usual).toFixed(1)} dB, which is ${quieter.toFixed(1)} dB below the quietest of these effects at its loudest. Its sections are on average ${perSection.join(', ')} dB loud, the last one being the first again.

These are numbers, not ears: they say that nothing hisses, clips or clicks, not that it sounds good.

Measured on ${today()} by \`scripts/measure/sound.ts\`, rendered by Edge or Chrome ${version} with the code of the game.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
