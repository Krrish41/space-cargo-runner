/** Numbers that describe one finished run. */
export interface RunTotals {
  distance: number;
  coins: number;
  cargoCollected: number;
  timeSurvived: number;
}

/** Final score. The backend recomputes it with the same formula (apps/backend/src/lib/runs.ts). */
export function computeScore({ distance, coins, cargoCollected, timeSurvived }: RunTotals): number {
  return Math.floor(distance) + coins * 10 + cargoCollected * 25 + Math.floor(timeSurvived);
}

export function computeXp(score: number): number {
  return Math.floor(score / 10);
}

/** Pilot level and the progress towards the next one, as a percentage. */
export function pilotRank(xp: number): { level: number; progress: number } {
  const level = Math.floor(Math.sqrt(xp / 100)) + 1;
  const floor = 100 * (level - 1) ** 2;
  const ceiling = 100 * level ** 2;
  return { level, progress: ((xp - floor) / (ceiling - floor)) * 100 };
}

/**
 * Text the pilot signs to prove they own a wallet. The backend rebuilds the same
 * text (apps/backend/src/lib/walletLink.ts), so both copies must stay identical.
 */
export function walletLinkMessage(address: string, publicId: string, issuedAt: number): string {
  return [
    'Space Cargo Runner: link this wallet to my pilot.',
    'This costs nothing and does not send a transaction.',
    '',
    `Wallet: ${address.toLowerCase()}`,
    `Pilot: ${publicId}`,
    `Issued: ${new Date(issuedAt).toISOString()}`,
  ].join('\n');
}
