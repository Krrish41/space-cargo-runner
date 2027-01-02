import { Prisma } from '@prisma/client';
import { publicIdOf } from './players';
import { prisma } from './prisma';

/**
 * Seasons of the leaderboard. A season is one month in UTC, written as 202612.
 *
 * Nothing has to run when a month ends: the next run simply gets the next number. So the free
 * server can sleep through the change.
 */
export const seasonOf = (time: Date): number => time.getUTCFullYear() * 100 + time.getUTCMonth() + 1;

/** The start of a season, or of one that comes `later`: 1 is the next season, -1 the one before. */
const startOf = (season: number, later = 0): Date => new Date(Date.UTC(Math.floor(season / 100), (season % 100) - 1 + later));

/** Enters saved runs on the board, which keeps the best run of each pilot and month. */
export const enterRuns = (db: Prisma.TransactionClient, which: Prisma.Sql) => db.$executeRaw`
  INSERT INTO "SeasonScore" ("seasonId", "userId", "score", "updatedAt")
  SELECT DISTINCT ON ("userId", to_char("createdAt", 'YYYYMM')) to_char("createdAt", 'YYYYMM')::int, "userId", "score", "createdAt"
  FROM "GameSession" WHERE "score" > 0 AND ${which}
  ORDER BY "userId", to_char("createdAt", 'YYYYMM'), "score" DESC, "createdAt"
  ON CONFLICT ("userId", "seasonId") DO UPDATE SET "score" = EXCLUDED."score", "updatedAt" = EXCLUDED."updatedAt"
  WHERE "SeasonScore"."score" < EXCLUDED."score"`;

/**
 * Enters what is missing for this season and the last one: runs from before seasons existed, and
 * those that the old server saved while this one was already starting.
 */
export const fillSeasons = (now = new Date()) => enterRuns(prisma, Prisma.sql`"createdAt" >= ${startOf(seasonOf(now), -1)}`);

/** Looks for the best run of this pilot and month again, after one was deleted. */
export async function recountSeason(tx: Prisma.TransactionClient, userId: string, at: Date): Promise<void> {
  const seasonId = seasonOf(at);
  await tx.seasonScore.deleteMany({ where: { userId, seasonId } });
  await enterRuns(tx, Prisma.sql`"userId" = ${userId} AND "createdAt" >= ${startOf(seasonId)} AND "createdAt" < ${startOf(seasonId, 1)}`);
}

const bestOf = (seasonId: number, take: number) => prisma.seasonScore.findMany({
  where: { seasonId, user: { banned: false } },
  orderBy: [{ score: 'desc' }, { updatedAt: 'asc' }],
  take,
  select: { score: true, user: { select: { id: true, username: true, xp: true, paint: true } } },
});

/** The board of the season that is running, and who won the last one. */
export async function seasonBoard(limit: number, now = new Date()) {
  const id = seasonOf(now);
  const [best, [winner]] = await Promise.all([bestOf(id, limit), bestOf(seasonOf(startOf(id, -1)), 1)]);
  return {
    season: {
      id,
      secondsLeft: Math.ceil((startOf(id, 1).getTime() - now.getTime()) / 1000),
      lastWinner: winner ? { username: winner.user.username, highScore: winner.score } : null,
    },
    leaderboard: best.map(({ score, user }) => ({ ...user, id: publicIdOf(user.id), highScore: score })),
  };
}
