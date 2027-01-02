export type PaintId = 'steel' | 'aurora' | 'ember';

/** Where the SCR for a paint go. Nobody has the key of this address, so they are gone for good. */
export const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';

/**
 * Paints for the ship that only SCR can buy. They change the look and nothing else.
 *
 * The amount of a payment alone says which paint it is for. So a price never changes, no two
 * paints have the same one, and a new paint gets a price that was never used.
 * The server has the same list in apps/backend/src/lib/paints.ts (a test compares the two).
 */
export const PAINTS: readonly { id: PaintId; name: string; price: number }[] = [
  { id: 'steel', name: 'Liquid Steel', price: 100 },
  { id: 'aurora', name: 'Northern Light', price: 250 },
  { id: 'ember', name: 'Ember Core', price: 500 },
];
