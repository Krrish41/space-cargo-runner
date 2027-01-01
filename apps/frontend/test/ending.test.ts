import { expect, test } from 'vitest';
import rules from '../../../packages/shared/src/sim.ts?raw';
import { howItEnded } from '../src/lib/ending';

test('every end that the rules know is explained, and the ones without fuel say so', () => {
  const ends = [...new Set(rules.match(/REASON: [A-Z ]+/g) ?? [])];
  expect(ends).toHaveLength(5);
  for (const end of ends) expect(howItEnded(end), end).toBeTruthy();
  // Mines and debris cost fuel. Only an asteroid costs hull.
  for (const end of ['FUEL DEPLETED', 'CATASTROPHIC DETONATION', 'DEBRIS COLLISION']) expect(howItEnded(`REASON: ${end}`)).toMatch(/^out of fuel/);
  expect(howItEnded('REASON: HULL COMPROMISED')).toMatch(/^hull at zero/);
});
