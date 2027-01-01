/** What the rules of a run say when it is over, in words that name what ran out. Mines and debris cost fuel, not hull. */
const ENDINGS: Record<string, string> = {
  'REASON: HULL COMPROMISED': 'hull at zero, an asteroid was the last hit',
  'REASON: FUEL DEPLETED': 'out of fuel',
  'REASON: CATASTROPHIC DETONATION': 'out of fuel, a mine took the last of it',
  'REASON: DEBRIS COLLISION': 'out of fuel, debris took the last of it',
  'REASON: END OF SHIFT': 'one hour is the longest run there is',
};

export const howItEnded = (failure: string): string | null => ENDINGS[failure] ?? null;
