import { dayOf, noProgress } from 'shared';
import type { Goal, Progress, Tally } from 'shared';
import { storage } from './storage';

/**
 * What the pilot has done so far: for the missions, the achievements and the skins. The server works it out
 * from the saved runs. This browser keeps a copy and adds the runs that the server does not have yet.
 */

const KEY = 'scr:progress';

/** Until January 2027, only the browser knew what was reached. It stays reached. */
const NOTED: readonly [key: string, field: keyof Tally, value: number][] = [
  ['achievement:first-haul', 'bestCargo', 1],
  ['achievement:five-hundred', 'bestDistance', 500],
  ['achievement:cargo-chain', 'bestCargo', 10],
  ['achievement:survivor', 'bestSeconds', 60],
  ['mission:mission-distance', 'bestDistance', 750],
  ['mission:mission-cargo', 'bestCargo', 12],
  ['mission:mission-survive', 'bestSeconds', 90],
  ['skin:magenta', 'bestDistance', 500],
  ['skin:gold', 'bestCargo', 10],
  ['skin:ace', 'bestSeconds', 90],
];

export function withNoted(progress: Progress): Progress {
  const ever = { ...progress.ever };
  for (const [key, field, value] of NOTED) if (storage.get(key) === 'true') ever[field] = Math.max(ever[field], value);
  return { ...progress, ever };
}

/** How far the clock of the server is ahead of this one. A day of missions begins when the server says so. */
let ahead = 0;
export const setServerTime = (now: number): void => {
  ahead = now - Date.now();
};
export const dayAt = (now: number): number => dayOf(now + ahead);

/** The progress of the last visit. A damaged one counts as none, and the server sends it again. */
export function savedProgress(): Progress {
  const none = noProgress(dayAt(Date.now()));
  const saved = storage.getJson<Progress>(KEY);
  const sound = (tally: Tally | undefined) => Object.keys(none.ever).every((field) => Number.isFinite(tally?.[field as keyof Tally]));
  return withNoted(saved && Number.isFinite(saved.day) && sound(saved.today) && sound(saved.ever) ? saved : none);
}

export const saveProgress = (progress: Progress): void => storage.setJson(KEY, progress);

const number = (value: number) => value.toLocaleString('en-US');

const LABELS: Record<keyof Tally, (target: string) => string> = {
  runs: (target) => `${target} runs today`,
  distance: (target) => `${target}m today`,
  cargo: (target) => `${target} cargo today`,
  seconds: (target) => `${target}s in flight today`,
  bestDistance: (target) => `${target}m in one run`,
  bestCargo: (target) => `${target} cargo in one run`,
  bestSeconds: (target) => `${target}s in one run`,
};

export const goalLabel = ({ field, target }: Goal): string => LABELS[field](number(target));

export const goalReward = ({ coins, xp }: Goal): string => (coins ? `+${coins} credits` : xp ? `+${xp} XP` : 'Void Ace skin');

/** "1,250 / 3,000", and the same as a share of 1. */
export function towards(value: number, target: number): { text: string; share: number } {
  const reached = Math.min(value, target);
  return { text: `${number(reached)} / ${number(target)}`, share: reached / target };
}
