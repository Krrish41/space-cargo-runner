import type { NextFunction, Request, Response } from 'express';

/**
 * The visitor's address. On Render every request comes through Cloudflare, which always sets
 * this header itself. Somebody with IPv6 has a whole /64 block, so that counts as one address.
 */
export function addressOf(req: Request): string {
  const ip = (process.env.RENDER && req.get('cf-connecting-ip')) || req.ip || 'unknown';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

interface Limit {
  max: number;
  windowMs: number;
}

/**
 * Fixed-window counter per key (an address or a pilot), kept in memory. It is enough for the single
 * instance this backend runs on; several instances would need a shared store.
 */
export function countHits({ max, windowMs }: Limit) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  /** Counts one more hit and returns the entry of this key. */
  const hit = (key: string) => {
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
  return { hit, allow: (key: string) => hit(key).count <= max };
}

/** Answers 429 when an address sends more than `max` requests per window. */
export function rateLimit(limit: Limit) {
  const counter = countHits(limit);

  return (req: Request, res: Response, next: NextFunction): void => {
    const { count, resetAt } = counter.hit(addressOf(req));
    if (count <= limit.max) {
      next();
      return;
    }
    res.setHeader('Retry-After', Math.ceil((resetAt - Date.now()) / 1000));
    const message = 'Too many requests. Try again shortly.';
    res.status(429).json({ success: false, message, error: message });
  };
}
