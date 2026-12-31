import type { LeaderboardEntry, LeaderboardPeriod } from 'shared';
import { seasonNow } from './format';
import { storage } from './storage';

/** A leaderboard as it was at some moment. */
export interface SavedBoard {
  at: string;
  leaderboard: LeaderboardEntry[];
}

const key = (period: LeaderboardPeriod) => `scr:board:${period}`;
/** Written by scripts/save-records.mjs before a release is built. Without it, a first visit waits for the server. */
const shipped = Object.values(import.meta.glob<SavedBoard>('../records.json', { eager: true, import: 'default' }))[0];

const isBoard = (board: SavedBoard | null | undefined): board is SavedBoard =>
  Number.isFinite(Date.parse(board?.at ?? '')) && Array.isArray(board?.leaderboard)
  && board.leaderboard.every((entry) => typeof entry?.username === 'string' && Number.isFinite(entry.highScore));

/** Whether a board still says something about its period. */
function isCurrent({ at }: SavedBoard, period: LeaderboardPeriod, now: number): boolean {
  if (period === 'allTime') return true;
  if (period === 'season') return seasonNow(Date.parse(at)).id === seasonNow(now).id;
  // A weekly board changes as days pass, even if nobody plays.
  return now - Date.parse(at) < 86_400_000;
}

/** The last answers of the server, so there is something to see while it wakes up. */
export const savedBoards = {
  get(period: LeaderboardPeriod, now = Date.now()): SavedBoard | null {
    const boards = [storage.getJson<SavedBoard>(key(period)), period === 'allTime' ? shipped : null].filter(isBoard);
    const newest = boards.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    return newest && isCurrent(newest, period, now) ? newest : null;
  },

  set(period: LeaderboardPeriod, leaderboard: LeaderboardEntry[]): SavedBoard {
    const board = { at: new Date().toISOString(), leaderboard };
    storage.setJson(key(period), board);
    return board;
  },
};
