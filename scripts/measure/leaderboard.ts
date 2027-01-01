/** Reads the season board from a large database in three ways: `npm run test:db`, then `npm run measure:leaderboard`. */
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { computer, prepareDatabase, processorLoad, report, spread, today } from './report';

const PILOTS = 50_000;
const RUNS = 1_000_000;
const MONTHS = 6;
const READS = 200;
const INDEX = 'SeasonScore_seasonId_score_updatedAt_idx';

async function main() {
  prepareDatabase();
  const { prisma } = await import('../../apps/backend/src/lib/prisma');
  const { enterRuns, fillSeasons, seasonBoard } = await import('../../apps/backend/src/lib/seasons');

  // The last moment of a month: on its first days a board is almost empty, and quick to read in every way.
  const now = new Date(`${new Date().toISOString().slice(0, 7)}-01T00:00:00Z`);
  now.setTime(now.getTime() - 1);

  await prisma.$executeRaw`TRUNCATE "User" CASCADE`;
  await prisma.$executeRaw`
    INSERT INTO "User" ("id", "username", "usernameLowercase", "updatedAt")
    SELECT 'pilot-' || i, 'Pilot ' || i, 'pilot ' || i, now() FROM generate_series(1, ${PILOTS}::int) i`;
  // Most runs are short and few are very good.
  await prisma.$executeRaw`
    INSERT INTO "GameSession" ("id", "userId", "distance", "score", "createdAt")
    SELECT gen_random_uuid(), 'pilot-' || (1 + floor(random() * ${PILOTS}::int))::int, 500, (1 + random() ^ 3 * 40000)::int, ${now}::timestamp - random() * ${MONTHS}::int * interval '30 days'
    FROM generate_series(1, ${RUNS}::int)`;
  await enterRuns(prisma, Prisma.sql`true`);
  await prisma.$executeRawUnsafe('VACUUM ANALYZE');
  const scores = await prisma.seasonScore.count();

  const month = (later: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + later));
  const bestFromRuns = (from: Date, to: Date, limit: number) => prisma.$queryRaw<{ username: string; score: number }[]>`
    SELECT u."username", max(s."score") AS "score" FROM "GameSession" s JOIN "User" u ON u."id" = s."userId"
    WHERE s."createdAt" >= ${from} AND s."createdAt" < ${to} AND NOT u."banned"
    GROUP BY u."id" ORDER BY 2 DESC LIMIT ${limit}`;
  const fromRuns = async () => {
    const [best, [winner]] = await Promise.all([bestFromRuns(month(0), month(1), 10), bestFromRuns(month(-1), month(0), 1)]);
    return [...best, winner].map(({ score }) => score);
  };
  const fromTable = async () => {
    const { leaderboard, season } = await seasonBoard(10, now);
    return [...leaderboard, season.lastWinner!].map(({ highScore }) => highScore);
  };
  assert.deepEqual(await fromTable(), await fromRuns(), 'both ways have to give the same board');

  const time = async (read: () => Promise<unknown>, reads: number) => {
    const ms: number[] = [];
    for (let i = -10; i < reads; i += 1) {
      const start = performance.now();
      await read();
      if (i >= 0) ms.push(performance.now() - start);
    }
    return ms;
  };
  const load = await processorLoad();
  const calculated = spread(await time(fromRuns, 30));
  const [{ indexdef }] = await prisma.$queryRaw<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE indexname = ${INDEX}`;
  await prisma.$executeRawUnsafe(`DROP INDEX "${INDEX}"`);
  const withoutIndex = spread(await time(fromTable, 30));
  await prisma.$executeRawUnsafe(indexdef);
  const withIndex = spread(await time(fromTable, READS));
  const start = performance.now();
  await fillSeasons(now);
  const fill = ((performance.now() - start) / 1000).toFixed(1);
  const [{ version }] = await prisma.$queryRaw<{ version: string }[]>`SELECT split_part(version(), ' on ', 1) AS "version"`;
  await prisma.$executeRaw`TRUNCATE "User" CASCADE`;
  await prisma.$disconnect();

  const size = `${RUNS.toLocaleString('en')} runs of ${PILOTS.toLocaleString('en')} pilots`;
  report(
    'leaderboard',
    `With ${size} in the database, reading the season board takes ${withIndex.split(' (')[0]}. Working it out from the runs each time takes ${calculated.split(' (')[0]}.`,
    `
| How the season board is read | Time |
| :--- | ---: |
| Worked out from all runs each time | ${calculated} |
| From \`SeasonScore\`, without its index | ${withoutIndex} |
| From \`SeasonScore\`, with its index | ${withIndex} |

One read is the ten best pilots of a full month and the winner of the month before, asked by the code of the server. The first number is the median of ${READS} reads (30 for the two slow ways), and nine of ten reads lie in the range behind it. The database held ${size} from ${MONTHS * 30} days, which gives ${scores.toLocaleString('en')} rows in \`SeasonScore\`. The runs are made up. Entering the runs of two months again, as the server does when it starts, took ${fill} seconds.

Measured on ${today()} by \`scripts/measure/leaderboard.ts\`: ${computer()}, ${version} in Docker. Before it started, the processor was ${load} busy.`,
  );
}

void main();
