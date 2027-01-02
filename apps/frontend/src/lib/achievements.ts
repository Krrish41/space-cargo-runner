import type { Tally } from 'shared';

export type AchievementGroup = 'flights' | 'distance' | 'cargo' | 'endurance' | 'seasons' | 'hangar';

export interface Achievement {
  name: string;
  text: string;
  group: AchievementGroup;
  target: number;
}

/** Those that a run can reach. The others are in components/screens/RecordsScreen.tsx, which loads when somebody opens it. */
export const FLOWN: readonly (Achievement & { field: keyof Tally })[] = [
  { group: 'flights', name: 'First Haul', text: 'Secure your first cargo crate.', field: 'bestCargo', target: 1 },
  { group: 'flights', name: 'Frequent Flyer', text: 'Finish 10 runs.', field: 'runs', target: 10 },
  { group: 'flights', name: 'Veteran', text: 'Finish 100 runs.', field: 'runs', target: 100 },
  { group: 'distance', name: 'Void Sprinter', text: 'Fly 500m in one run.', field: 'bestDistance', target: 500 },
  { group: 'distance', name: 'Deep Space', text: 'Fly 8,000m in one run.', field: 'bestDistance', target: 8000 },
  { group: 'distance', name: 'Long Haul', text: 'Fly 200,000m in all runs together.', field: 'distance', target: 200_000 },
  { group: 'cargo', name: 'Cargo Chain', text: 'Collect 10 cargo in one run.', field: 'bestCargo', target: 10 },
  { group: 'cargo', name: 'Full Hold', text: 'Collect 65 cargo in one run.', field: 'bestCargo', target: 65 },
  { group: 'cargo', name: 'Freight Line', text: 'Collect 1,500 cargo in all runs together.', field: 'cargo', target: 1500 },
  { group: 'endurance', name: 'Cold Nerves', text: 'Stay in flight for 60 seconds.', field: 'bestSeconds', target: 60 },
  { group: 'endurance', name: 'Steady Hands', text: 'Stay in flight for 2 minutes.', field: 'bestSeconds', target: 120 },
  { group: 'endurance', name: 'Night Shift', text: 'Spend an hour in flight, all runs together.', field: 'seconds', target: 3600 },
];

/** Names of the achievements that this step of the progress has reached. */
export const newlyFlown = (before: Tally, after: Tally): string[] =>
  FLOWN.filter(({ field, target }) => before[field] < target && after[field] >= target).map(({ name }) => name);
