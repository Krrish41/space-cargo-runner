import type { Prisma } from '@prisma/client';
import { dayOf } from './missions';
import type { Progress, Tally } from './missions';
import { seasonOf } from './seasons';

/** What a pilot has done so far. Everything is worked out from the saved runs, so it cannot get out of step with them. */
export async function progressOf(db: Prisma.TransactionClient, userId: string, now: Date): Promise<Progress> {
  const day = dayOf(now.getTime());
  const midnight = new Date(day * 86_400_000);
  const [row] = await db.$queryRaw<[Record<string, number>]>`
    WITH runs AS (SELECT "distance" AS d, "cargoCollected" AS c, "seconds" AS s, "createdAt" >= ${midnight} AS today FROM "GameSession" WHERE "userId" = ${userId})
    SELECT
      count(*)::float8 AS "runs", coalesce(sum(d), 0)::float8 AS "distance", coalesce(sum(c), 0)::float8 AS "cargo", coalesce(sum(s), 0)::float8 AS "seconds",
      coalesce(max(d), 0) AS "bestDistance", coalesce(max(c), 0) AS "bestCargo", coalesce(max(s), 0) AS "bestSeconds",
      (count(*) FILTER (WHERE today))::float8 AS "runsToday", coalesce(sum(d) FILTER (WHERE today), 0)::float8 AS "distanceToday",
      coalesce(sum(c) FILTER (WHERE today), 0)::float8 AS "cargoToday", coalesce(sum(s) FILTER (WHERE today), 0)::float8 AS "secondsToday",
      coalesce(max(d) FILTER (WHERE today), 0) AS "bestDistanceToday", coalesce(max(c) FILTER (WHERE today), 0) AS "bestCargoToday",
      coalesce(max(s) FILTER (WHERE today), 0) AS "bestSecondsToday"
    FROM runs`;
  const tally = (when: '' | 'Today'): Tally => ({
    runs: row[`runs${when}`],
    distance: row[`distance${when}`],
    cargo: row[`cargo${when}`],
    seconds: row[`seconds${when}`],
    bestDistance: row[`bestDistance${when}`],
    bestCargo: row[`bestCargo${when}`],
    bestSeconds: row[`bestSeconds${when}`],
  });
  return { day, today: tally('Today'), ever: tally('') };
}

/** What only the achievements need, asked when somebody opens the records. */
export async function honoursOf(db: Prisma.TransactionClient, userId: string, now: Date): Promise<{ bestPlace: number | null; withdrawals: number }> {
  const [row] = await db.$queryRaw<[{ bestPlace: number | null; withdrawals: number }]>`
    SELECT
      (SELECT count(*)::int FROM "RewardClaim" WHERE "userId" = ${userId} AND "claimed" AND "status" = 'approved') AS "withdrawals",
      -- The best place at the end of a season. Counting stops at ten pilots in front.
      (SELECT min(1 + (SELECT count(*) FROM (
          SELECT 1 FROM "SeasonScore" other JOIN "User" pilot ON pilot."id" = other."userId" AND NOT pilot."banned"
          WHERE other."seasonId" = mine."seasonId" AND other."score" >= mine."score"
            AND (other."score" > mine."score" OR other."updatedAt" < mine."updatedAt")
          LIMIT 10) ahead))::int
        FROM "SeasonScore" mine WHERE mine."userId" = ${userId} AND mine."seasonId" < ${seasonOf(now)}) AS "bestPlace"`;
  return row;
}
