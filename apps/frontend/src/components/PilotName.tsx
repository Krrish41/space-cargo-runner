import { pilotName } from '../lib/format';
import { gradientOf, lookOf } from '../lib/paints';

/** The name of a pilot on a board, with a mark in the colours of the paint on the ship. */
export function PilotName({ username, paint }: { username: string; paint?: string }) {
  const look = lookOf(paint);
  return <>{look && <i className="paint-mark" title={look.name} style={{ background: gradientOf(look) }} />}{pilotName(username)}</>;
}
