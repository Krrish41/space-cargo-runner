import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';

/**
 * The visitor's address. On Render every request comes through Cloudflare, which always sets
 * its own header. On Vercel `req.ip` is right, because Vercel replaces `x-forwarded-for` itself.
 * Somebody with IPv6 has a whole /64 block, so that counts as one address.
 */
export function addressOf(req: Request): string {
  const ip = (process.env.RENDER && req.get('cf-connecting-ip')) || req.ip || 'unknown';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

interface Limit {
  max: number;
  windowMs: number;
}

interface Hits {
  count: number;
  resetAt: number;
}

/** Counts one more hit for a key, which is an address or a pilot, and returns what it has now. */
type Counter = (key: string) => Hits | Promise<Hits>;

/**
 * Counts in memory. That is free, but every instance of the server counts for itself. So it only
 * keeps one visitor from flooding an instance.
 */
function countInMemory(windowMs: number): Counter {
  const hits = new Map<string, Hits>();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
    }
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    return entry;
  };
}

/**
 * Counts in the database, for limits that have to hold for all instances together and after a
 * restart. The key is stored as a hash, so that no visitor's address lies in the database.
 */
export function countInDatabase(name: string, windowMs: number) {
  return async (key: string): Promise<Hits> => {
    const hash = crypto.createHmac('sha256', process.env.ADMIN_TOKEN_SECRET || name).update(`${name}:${key}`).digest('hex');
    const now = new Date();
    const resetAt = new Date(now.getTime() + windowMs);
    // One statement, so that requests at the same moment are all counted.
    const [hits] = await prisma.$queryRaw<{ count: number; resetAt: Date }[]>`
      INSERT INTO "HitCount" ("key", "count", "resetAt") VALUES (${hash}, 1, ${resetAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "HitCount"."resetAt" <= ${now} THEN 1 ELSE "HitCount"."count" + 1 END,
        "resetAt" = CASE WHEN "HitCount"."resetAt" <= ${now} THEN ${resetAt} ELSE "HitCount"."resetAt" END
      RETURNING "count", "resetAt"`;
    // Now and then somebody has to clear away what is over.
    if (hits.count === 1) await prisma.hitCount.deleteMany({ where: { resetAt: { lte: now } } });
    return { count: hits.count, resetAt: hits.resetAt.getTime() };
  };
}

/** Answers 429 when an address sends more than `max` requests per window. */
export function rateLimit({ max, windowMs }: Limit, count: Counter = countInMemory(windowMs)) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const hits = await count(addressOf(req));
      if (hits.count <= max) {
        next();
        return;
      }
      res.setHeader('Retry-After', Math.ceil((hits.resetAt - Date.now()) / 1000));
      const message = 'Too many requests. Try again shortly.';
      res.status(429).json({ success: false, message, error: message });
    } catch (error) {
      next(error);
    }
  };
}
