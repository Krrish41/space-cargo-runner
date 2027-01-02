import type { FeedItem, LeaderboardEntry } from 'shared';

export const BOARD_SIZE = 10;

/** The board after this run. Whoever reached a score first stays in front. */
export function withRun(board: LeaderboardEntry[], { id, username, highScore, paint }: FeedItem): LeaderboardEntry[] {
  const old = board.find((entry) => entry.id === id);
  if (old && old.highScore >= highScore) return board;
  const others = board.filter((entry) => entry !== old);
  const ahead = others.filter((entry) => entry.highScore >= highScore);
  return [...ahead, { id, username, highScore, paint }, ...others.slice(ahead.length)].slice(0, BOARD_SIZE);
}
