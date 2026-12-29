import type { RunTicket, Ship } from '@prisma/client';
import { isUuid } from './players';
import { isField, MAX_STEERING_LENGTH, MAX_TICKS, OLDEST_RULES, replayRun, RULES_VERSION, TICKS_PER_SECOND } from './sim';
import type { RunSetup } from './sim';

/**
 * Checking a finished run.
 *
 * The browser does not send a result. It sends how the ship was steered, and the
 * server plays the run again with the same rules (lib/sim.ts) to find out what came
 * out of it. A made-up score is therefore impossible: only steering that really
 * collects the cargo gives credits.
 */

export interface RunTotals {
  distance: number;
  coins: number;
  cargoCollected: number;
  timeSurvived: number;
}

export interface FlownRun {
  runId: string;
  setup: RunSetup;
  steering: string;
  ticks: number;
  seconds: number;
}

/** Runs without a ticket are accepted this long after a pilot's first sign-in. */
const NO_TICKET_MS = 10 * 60 * 1000;

const isLevel = (value: unknown, bought: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= bought;

/**
 * Reads a run from a request. Returns the reason if it cannot be right.
 *
 * Seed and difficulty come from the ticket. Somebody who plays for the first time
 * while the server is still waking up has no ticket yet, so a new pilot may also
 * hand in runs with a seed of their own.
 */
export function readRun(
  body: Record<string, unknown>,
  ticket: RunTicket | null,
  pilot: { createdAt: Date; ship: Ship | null },
  now = Date.now()
): FlownRun | string {
  const { runId, rules, seed, width, height, shieldLevel, fuelLevel, gold, ticks, steering } = body;
  if (!isUuid(runId)) return 'Missing or invalid runId';
  if (typeof rules !== 'number' || !Number.isInteger(rules) || rules < OLDEST_RULES || rules > RULES_VERSION) {
    return 'This run was played with another version of the game. Reload the page.';
  }
  if (!isField(width, height, rules)) return 'The playing field has an impossible size';
  if (!isLevel(shieldLevel, pilot.ship?.shieldLevel ?? 1) || !isLevel(fuelLevel, pilot.ship?.fuelLevel ?? 1)) {
    return 'The ship does not have these upgrades';
  }
  if (typeof ticks !== 'number' || !Number.isInteger(ticks) || ticks < 1 || ticks > MAX_TICKS) return 'The run has an impossible length';
  if (typeof steering !== 'string' || steering.length > MAX_STEERING_LENGTH) return 'The steering log is missing or invalid';

  let origin = ticket && { seed: ticket.seed, speedScale: ticket.speedScale, spawnScale: ticket.spawnScale };
  if (!origin) {
    if (typeof seed !== 'number' || !Number.isInteger(seed)) return 'The run has no ticket';
    if (now - pilot.createdAt.getTime() > NO_TICKET_MS) return 'The run has no ticket';
    origin = { seed, speedScale: 1, spawnScale: 1 };
  }
  // Which skins are unlocked is known only to the browser, so `gold` is taken as it comes.
  return {
    runId,
    setup: { ...origin, rules, width: width as number, height: height as number, shieldLevel, fuelLevel, gold: gold === true },
    steering,
    ticks,
    seconds: ticks / TICKS_PER_SECOND,
  };
}

/** What the run really gave, or null if the steering does not lead to the claimed end. */
export function flyAgain({ setup, steering, ticks }: FlownRun): RunTotals | null {
  return replayRun(setup, steering, ticks)?.totals() ?? null;
}

/** Same formula as packages/shared/src/scoring.ts (a test compares the two). */
export function scoreOf(run: RunTotals): number {
  return run.distance + run.coins * 10 + run.cargoCollected * 25 + run.timeSurvived;
}

export const xpOf = (score: number): number => Math.floor(score / 10);

export const MISSION_BONUSES = [
  { id: 'mission-distance', field: 'distance', target: 750, coins: 0, xp: 75 },
  { id: 'mission-cargo', field: 'cargoCollected', target: 12, coins: 120, xp: 0 },
] as const;

/**
 * Air time stops a program from playing faster than real time. Every second that
 * passes adds one second of play, up to an hour, and every run uses up its length.
 */
const MAX_AIRTIME_S = 60 * 60;

export function airtimeLeft(pilot: { airtimeSeconds: number; airtimeAt: Date }, now = Date.now()): number {
  return Math.min(MAX_AIRTIME_S, pilot.airtimeSeconds + Math.max(0, now - pilot.airtimeAt.getTime()) / 1000);
}
