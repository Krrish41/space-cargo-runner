import crypto from 'crypto';
import type { Prisma } from '@prisma/client';

/**
 * Everything other players can see (leaderboard, feed, socket broadcasts) carries this
 * one-way public id. The real id stays between the server and the pilot's own browser,
 * although it opens nothing: requests are signed in with a key (lib/auth.ts).
 */
export function publicIdOf(userId: string): string {
  return crypto.createHash('sha256').update(`scr-public:${userId}`).digest('hex').slice(0, 16);
}

export type UserWithShip = Prisma.UserGetPayload<{ include: { ship: true } }>;

/** Lets only one transaction at a time change what belongs to this pilot. */
export const lockPilot = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

/** The pilot's own profile, without internal columns. */
export function toOwnProfile(user: UserWithShip) {
  return {
    id: user.id,
    publicId: publicIdOf(user.id),
    username: user.username,
    walletAddress: user.walletAddress,
    coins: user.coins,
    xp: user.xp,
    highScore: user.highScore,
    paint: user.paint,
    paints: user.paints,
    ship: user.ship,
  };
}

/** The largest number that fits into the whole-number columns of the database. */
export const MAX_INT = 2_147_483_647;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Letters, digits, spaces and . _ - (3 to 20 characters). Returns null if not allowed. */
export function cleanUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // The same letter can be written in two ways. Without this, two pilots could have names that look the same.
  const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{M}\p{N} ._-]{3,20}$/u.test(name) ? name : null;
}
