import { RULES_VERSION } from 'shared';
import { newRunId } from './runQueue';
import { storage } from './storage';

/** Permission from the server for one run, with the random seed that run is played with. */
export interface Ticket {
  id: string;
  seed: number;
  speedScale: number;
  spawnScale: number;
}

/** What a run is started with. */
export interface Flight extends Ticket {
  /** False if the server will not accept the run, because there was no ticket left. */
  counts: boolean;
}

const KEY = 'scr:tickets';
/** Enough for a good while without the server. */
const RESERVE = 10;

interface Stock {
  pilot: string;
  rules: number;
  tickets: Ticket[];
}
let memory: Stock | null = null;

/** Read from storage every time, because another tab may have used some. */
function stockOf(pilot: string): Ticket[] {
  const stock = storage.getJson<Stock>(KEY) ?? memory;
  return stock?.pilot === pilot && stock.rules === RULES_VERSION && Array.isArray(stock.tickets) ? stock.tickets : [];
}

function save(pilot: string, tickets: Ticket[]): void {
  memory = { pilot, rules: RULES_VERSION, tickets };
  storage.setJson(KEY, memory);
}

export const tickets = {
  /** How many to ask the server for. */
  missing: (pilot: string): number => Math.max(0, RESERVE - stockOf(pilot).length),

  add(pilot: string, more: Ticket[]): void {
    save(pilot, [...stockOf(pilot), ...more]);
  },

  /**
   * Takes the next ticket. Somebody who has never reached the server plays with a seed
   * of their own; the server accepts that from new pilots.
   */
  take(pilot: string | undefined): Flight {
    const [next, ...rest] = pilot ? stockOf(pilot) : [];
    if (next) {
      save(pilot!, rest);
      return { ...next, counts: true };
    }
    const seed = crypto.getRandomValues(new Int32Array(1))[0];
    return { id: newRunId(), seed, speedScale: 1, spawnScale: 1, counts: storage.get('userId') === null };
  },
};