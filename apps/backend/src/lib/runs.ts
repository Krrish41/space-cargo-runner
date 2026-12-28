/**
 * Rules for accepting a finished run.
 *
 * The game runs in the browser, so the server cannot see it being played. What it
 * can do is refuse numbers the game is unable to produce, and work out score, XP
 * and mission bonuses itself instead of trusting the client.
 */

export interface RunInput {
  distance: number;
  coins: number;
  cargoCollected: number;
  timeSurvived: number;
}

// The ship covers 30 m/s at the start and never more than 80 m/s (MainScene.updateDifficulty).
const MIN_METRES_PER_SECOND = 30;
export const MAX_METRES_PER_SECOND = 80;
// Best pickup: a data cache with Double Score gives 60 credits for 3 cargo.
const MAX_COINS_PER_CARGO = 20;
// One object spawns every 380 ms at most, and at best each one is a data cache.
const MAX_CARGO_PER_SECOND = 8;

const MAX_DISTANCE = 250_000;

const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;

/** Returns the checked run, or the reason it was refused. */
export function parseRun(body: Record<string, unknown>, spawnScale = 1): RunInput | string {
  const distance = count(body.distance);
  const coins = count(body.coins);
  const cargoCollected = count(body.cargoCollected);
  if (distance === null || coins === null || cargoCollected === null) return 'Run numbers are missing or invalid';
  if (distance > MAX_DISTANCE) return 'Distance is not possible';

  const longestTime = Math.ceil(distance / MIN_METRES_PER_SECOND) + 5;
  if (cargoCollected > 10 + longestTime * MAX_CARGO_PER_SECOND * Math.max(1, spawnScale)) return 'Cargo count is not possible';
  if (coins > cargoCollected * MAX_COINS_PER_CARGO) return 'Credits do not match the cargo collected';

  // Older clients send only the final score, so the time is what is left of it.
  const base = distance + coins * 10 + cargoCollected * 25;
  const claimedTime = count(body.timeSurvived) ?? Math.max(0, (count(body.score) ?? base) - base);
  return { distance, coins, cargoCollected, timeSurvived: Math.min(claimedTime, longestTime) };
}

/** Same formula as packages/shared/src/scoring.ts (a test compares the two). */
export function scoreOf(run: RunInput): number {
  return run.distance + run.coins * 10 + run.cargoCollected * 25 + run.timeSurvived;
}

export const xpOf = (score: number): number => Math.floor(score / 10);

export const MISSION_BONUSES = [
  { id: 'mission-distance', field: 'distance', target: 750, coins: 0, xp: 75 },
  { id: 'mission-cargo', field: 'cargoCollected', target: 12, coins: 120, xp: 0 },
] as const;

/**
 * Seconds of play the pilot can have fitted in since their account was made, or in
 * the last day if that is shorter. The allowance covers runs played while the
 * server was still waking up, before the account existed.
 */
export const PLAYTIME_WINDOW_MS = 24 * 60 * 60 * 1000;
const PLAYTIME_ALLOWANCE_S = 15 * 60;

export function exceedsPlaytime(metresInWindow: number, accountCreatedAt: Date, now = Date.now()): boolean {
  const elapsed = Math.min(PLAYTIME_WINDOW_MS, now - accountCreatedAt.getTime()) / 1000;
  return metresInWindow / MAX_METRES_PER_SECOND > elapsed + PLAYTIME_ALLOWANCE_S;
}
