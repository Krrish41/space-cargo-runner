import crypto from 'crypto';
import type { Request, Response } from 'express';
import { ChainError } from './chain';
import type { UserWithShip } from './players';
import { prisma } from './prisma';

/**
 * Every browser makes its own random key and sends it with each request. The key is
 * the password of the pilot; the server keeps only its hash. A pilot can have several
 * keys, one per browser that signed in with the pilot's wallet.
 */
const KEY = /^Bearer ([A-Za-z0-9_-]{43})$/;

/** Hash of the key in the request, or null if there is none. */
export function keyHashOf(req: Request): string | null {
  const key = KEY.exec(req.headers.authorization ?? '')?.[1];
  return key ? crypto.createHash('sha256').update(key).digest('hex') : null;
}

export async function findPilotByKey(hash: string): Promise<UserWithShip | null> {
  const row = await prisma.pilotKey.findUnique({ where: { hash }, include: { user: { include: { ship: true } } } });
  return row?.user ?? null;
}

type PilotHandler = (req: Request, res: Response, pilot: UserWithShip) => Promise<void>;

/** Runs `handler` with the pilot the key belongs to. Answers 401 without a valid key, and 500 with `failure` when it throws. */
export function asPilot(failure: string, handler: PilotHandler) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const hash = keyHashOf(req);
      const pilot = hash && (await findPilotByKey(hash));
      if (!pilot) {
        res.status(401).json({ success: false, message: 'Your session is not valid. Reload the page.' });
        return;
      }
      await handler(req, res, pilot);
    } catch (error) {
      if (error instanceof ChainError) {
        res.status(503).json({ success: false, message: error.message });
        return;
      }
      console.error(`${req.method} ${req.path} failed:`, error);
      if (!res.headersSent) res.status(500).json({ success: false, message: failure });
    }
  };
}
