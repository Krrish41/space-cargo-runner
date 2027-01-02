/**
 * Missions: three new ones each day, and a longer way of nine steps.
 *
 * This file exists twice, in packages/shared/src and in apps/backend/src/lib, because the backend folder is
 * built on its own. Both copies have to be the same, and a test compares them.
 *
 * Nothing notes that a mission was paid. Whoever had not reached it before a run and has reached it after
 * the run gets the reward with that run.
 */

/** What a pilot has done, added up, and the best of it in one run. */
export interface Tally {
  runs: number;
  distance: number;
  cargo: number;
  seconds: number;
  bestDistance: number;
  bestCargo: number;
  bestSeconds: number;
}

export interface Progress {
  /** The day that `today` belongs to, counted in UTC from 1 January 1970. */
  day: number;
  today: Tally;
  ever: Tally;
}

export interface Goal {
  id: string;
  field: keyof Tally;
  target: number;
  coins: number;
  xp: number;
}

const NOTHING: Tally = { runs: 0, distance: 0, cargo: 0, seconds: 0, bestDistance: 0, bestCargo: 0, bestSeconds: 0 };

export const dayOf = (ms: number): number => Math.floor(ms / 86_400_000);

export const noProgress = (day: number): Progress => ({ day, today: NOTHING, ever: NOTHING });

/** The same progress on a later day, when nothing of today is done yet. */
export const onDay = (progress: Progress, day: number): Progress => (progress.day === day ? progress : { ...progress, day, today: NOTHING });

const goal = (id: string, field: keyof Tally, target: number, coins: number, xp = 0): Goal => ({ id, field, target, coins, xp });

// One goal of each row is chosen per day. The dearest of each give 150 credits together, which is the most
// that a day is worth. The rows have 3, 4 and 5 goals, so the same three come back only after 60 days.
// The targets come from docs/measurements.md ("How far a run goes"): all of them can be reached in a few runs.
const DAILY: readonly Goal[][] = [
  [goal('far-2000', 'bestDistance', 2000, 30), goal('far-3000', 'bestDistance', 3000, 40), goal('far-4000', 'bestDistance', 4000, 50)],
  [goal('cargo-30', 'cargo', 30, 35), goal('cargo-40', 'cargo', 40, 40), goal('cargo-50', 'cargo', 50, 45), goal('cargo-60', 'cargo', 60, 50)],
  [
    goal('runs-3', 'runs', 3, 30), goal('long-45', 'bestSeconds', 45, 40), goal('distance-10000', 'distance', 10_000, 45),
    goal('time-180', 'seconds', 180, 45), goal('runs-5', 'runs', 5, 50),
  ],
];

/** The three missions of a day, the same for everybody. */
export const dailyGoals = (day: number): Goal[] => DAILY.map((goals) => goals[day % goals.length]);

/** Three steps each for distance, cargo and time in one run. Each is paid once. The first ones are the missions from before 2027. */
export const LONG_WAY: readonly Goal[] = [
  goal('mission-distance', 'bestDistance', 750, 0, 75), goal('way-distance-2', 'bestDistance', 5000, 150), goal('way-distance-3', 'bestDistance', 15_000, 300),
  goal('mission-cargo', 'bestCargo', 12, 120), goal('way-cargo-2', 'bestCargo', 40, 150), goal('way-cargo-3', 'bestCargo', 120, 300),
  goal('way-time-1', 'bestSeconds', 45, 0, 75), goal('mission-survive', 'bestSeconds', 90, 0), goal('way-time-3', 'bestSeconds', 200, 300),
];

/** The most that missions can add to one run: all steps of the way at once, and all three of the day. */
export const MOST_MISSION_COINS = LONG_WAY.reduce((sum, { coins }) => sum + coins, 150);

const add = (tally: Tally, distance: number, cargo: number, seconds: number): Tally => ({
  runs: tally.runs + 1,
  distance: tally.distance + distance,
  cargo: tally.cargo + cargo,
  seconds: tally.seconds + seconds,
  bestDistance: Math.max(tally.bestDistance, distance),
  bestCargo: Math.max(tally.bestCargo, cargo),
  bestSeconds: Math.max(tally.bestSeconds, seconds),
});

/** The progress after one more run. */
export function afterRun(
  before: Progress,
  run: { distance: number; cargoCollected: number; timeSurvived: number },
  day: number,
): Progress {
  const { today, ever } = onDay(before, day);
  const numbers = [Math.floor(run.distance), run.cargoCollected, Math.floor(run.timeSurvived)] as const;
  return { day, today: add(today, ...numbers), ever: add(ever, ...numbers) };
}

/** The missions that this step of the progress has completed. */
export function completed(before: Progress, after: Progress): Goal[] {
  const { today } = onDay(before, after.day);
  return [
    ...dailyGoals(after.day).filter(({ field, target }) => today[field] < target && after.today[field] >= target),
    ...LONG_WAY.filter(({ field, target }) => before.ever[field] < target && after.ever[field] >= target),
  ];
}
