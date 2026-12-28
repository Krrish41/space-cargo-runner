import type { RunTotals } from 'shared';
import { storage } from './storage';

/** A finished run that the server has not confirmed yet. */
export interface PendingRun extends RunTotals {
  runId: string;
  score: number;
  xp: number;
  bonusCoins: number;
  bonusXp: number;
}

const KEY = 'scr:pendingRuns';
const MAX_RUNS = 50;

/** crypto.randomUUID is missing on plain http, for example when testing on a phone over the local network. */
export function newRunId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const runQueue = {
  all(): PendingRun[] {
    const runs = storage.getJson<PendingRun[]>(KEY);
    return Array.isArray(runs) ? runs : [];
  },

  add(run: PendingRun): void {
    storage.setJson(KEY, [...runQueue.all(), run].slice(-MAX_RUNS));
  },

  remove(runId: string): void {
    storage.setJson(KEY, runQueue.all().filter((run) => run.runId !== runId));
  },
};
