import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { MEASURE_DATABASE_URL } from '../test-env.mjs';

/** Creates the empty database of the measurements, and points the backend code at it. Call it before importing that code. */
export function prepareDatabase() {
  process.env.DATABASE_URL = MEASURE_DATABASE_URL;
  execSync('npm --workspace backend exec -- prisma db push --skip-generate', { stdio: 'pipe' });
}

/** The middle value, and in brackets the range that holds nine of ten values: "12 ms (10 to 19)". */
export function spread(values: number[]): string {
  const sorted = [...values].sort((a, b) => a - b);
  const digits = sorted[sorted.length >> 1] < 10 ? 1 : 0;
  const at = (share: number) => sorted[Math.round((sorted.length - 1) * share)].toFixed(digits);
  return `${at(0.5)} ms (${at(0.05)} to ${at(0.95)})`;
}

/** How busy the processor is right now. Times that were measured on a busy computer say little. */
export async function processorLoad(): Promise<string> {
  const times = () => os.cpus().map(({ times: { idle, ...busy } }) => [idle, Object.values(busy).reduce((sum, part) => sum + part, idle)]);
  const before = times();
  await sleep(3000);
  const after = times();
  const sum = (part: number) => after.reduce((total, core, i) => total + core[part] - before[i][part], 0);
  return `${Math.round(100 * (1 - sum(0) / sum(1)))} %`;
}

export const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export const computer = () => `${os.cpus()[0].model.replace(/\((R|TM)\)/g, '').trim()}, ${os.version()}, Node ${process.versions.node}`;

/** Writes a result between its marks: the details into the docs, one sentence into the README if there is one. */
export function report(name: string, sentence: string | null, details: string): void {
  for (const [file, text] of [['docs/measurements.md', `\n${details.trim()}\n`], ['README.md', sentence]] as const) {
    if (text === null) continue;
    const old = fs.readFileSync(file, 'utf8');
    const marks = new RegExp(`(<!-- ${name} -->)[^]*?(<!-- /${name} -->)`);
    if (!marks.test(old)) throw new Error(`${file} has no marks for ${name}`);
    fs.writeFileSync(file, old.replace(marks, (_, start: string, end: string) => start + text + end));
  }
  console.log(details.trim());
}
