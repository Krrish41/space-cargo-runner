/**
 * Asks the server for the best flights and saves them for the page, so a first visit has something
 * to show while the free server wakes up. The page prints the date of the file next to them.
 *
 * node scripts/save-records.mjs https://space-cargo-api.vercel.app
 *
 * Without an answer no file is written, and the page is built without records.
 */
import { writeFile } from 'node:fs/promises';

const FILE = new URL('../apps/frontend/src/records.json', import.meta.url);
/** The server may be asleep. Nobody waits for this page, so it gets plenty of time. */
const PATIENCE_MS = 150_000;

const server = process.argv[2];
if (!server) throw new Error('Usage: node scripts/save-records.mjs <address of the server>');

const answer = await fetch(new URL('/api/leaderboard?period=allTime&limit=10', server), { signal: AbortSignal.timeout(PATIENCE_MS) });
if (!answer.ok) throw new Error(`The server answered with ${answer.status}`);
const { period, leaderboard } = await answer.json();
if (period !== 'allTime' || !Array.isArray(leaderboard)) throw new Error('The answer is not the all-time leaderboard');

const records = { at: new Date().toISOString(), leaderboard: leaderboard.map(({ id, username, highScore }) => ({ id, username, highScore })) };
await writeFile(FILE, `${JSON.stringify(records)}\n`);
console.log(`Saved ${records.leaderboard.length} records`);
