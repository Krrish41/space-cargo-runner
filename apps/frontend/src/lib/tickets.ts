import { OLDEST_RULES, RULES_VERSION } from 'shared';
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
  /** The rules of the server that gave the ticket. They can be one version behind while an update is rolled out. */
  rules: number;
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
function stockOf(pilot: string): Stock {
  const stock = storage.getJson<Stock>(KEY) ?? memory;
  const usable = stock?.pilot === pilot && stock.rules >= OLDEST_RULES && stock.rules <= RULES_VERSION && Array.isArray(stock.tickets);
  return usable ? stock : { pilot, rules: RULES_VERSION, tickets: [] };
}

function save(stock: Stock): void {
  memory = stock;
  storage.setJson(KEY, stock);
}

export const tickets = {
  /** How many to ask the server for. Tickets for older rules should be replaced. */
  missing(pilot: string): number {
    const { rules, tickets } = stockOf(pilot);
    return rules === RULES_VERSION ? Math.max(0, RESERVE - tickets.length) : RESERVE;
  },

  add(pilot: string, rules: number, more: Ticket[]): void {
    const old = stockOf(pilot);
    save({ pilot, rules, tickets: [...(old.rules === rules ? old.tickets : []), ...more].slice(-RESERVE) });
  },

  /**
   * Takes the next ticket. Somebody who has never reached the server plays with a seed
   * of their own; the server accepts that from new pilots.
   */
  take(pilot: string | undefined): Flight {
    const stock = pilot ? stockOf(pilot) : null;
    if (stock?.tickets.length) {
      const [next, ...rest] = stock.tickets;
      save({ ...stock, tickets: rest });
      return { ...next, rules: stock.rules, counts: true };
    }
    const seed = crypto.getRandomValues(new Int32Array(1))[0];
    return { id: newRunId(), rules: RULES_VERSION, seed, speedScale: 1, spawnScale: 1, counts: storage.get('userId') === null };
  },
};