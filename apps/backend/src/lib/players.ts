import crypto from 'crypto';
import type { Prisma } from '@prisma/client';

/**
 * A pilot's `id` is the only thing a guest needs to act as that pilot, so it is
 * a secret between the server and that browser. Everything other players can see
 * (leaderboard, feed, socket broadcasts) carries this one-way public id instead.
 */
export function publicIdOf(userId: string): string {
  return crypto.createHash('sha256').update(`scr-public:${userId}`).digest('hex').slice(0, 16);
}

export type UserWithShip = Prisma.UserGetPayload<{ include: { ship: true } }>;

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
    ship: user.ship,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Letters, digits, spaces and . _ - (3 to 20 characters). Returns null if not allowed. */
export function cleanUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{M}\p{N} ._-]{3,20}$/u.test(name) ? name : null;
}
