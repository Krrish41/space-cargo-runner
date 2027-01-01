/** How long until every connected player has a new score: `npm run test:db`, then `npm run measure:live`. */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { fly } from '../../e2e/autopilot';
import { RULES_VERSION } from '../../packages/shared/src/sim';
import { MEASURE_BACKEND_PORT } from '../test-env.mjs';
import { computer, prepareDatabase, processorLoad, report, spread, today } from './report';

const PLAYERS = [100, 250, 500];
const PILOTS = 20;
const SERVER = `http://127.0.0.1:${MEASURE_BACKEND_PORT}`;

interface Pilot {
  key: string;
  address: string;
  id: string;
  publicId: string;
}

/** Every pilot has an address of their own, like real players. The server limits the requests of each address. */
async function post<T>(path: string, body: unknown, { key, address }: Pick<Pilot, 'key' | 'address'>): Promise<T> {
  const response = await fetch(`${SERVER}/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-forwarded-for': address },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json() as Promise<T>;
}

async function main() {
  prepareDatabase();
  const { prisma } = await import('../../apps/backend/src/lib/prisma');
  await prisma.$executeRaw`TRUNCATE "User" CASCADE`;
  // A process of its own, like on the real server. Without a key it never talks to the blockchain.
  const server = spawn(process.execPath, ['--import', 'tsx', 'apps/backend/src/index.ts'], {
    env: { ...process.env, PORT: String(MEASURE_BACKEND_PORT), GAME_SERVER_PRIVATE_KEY: '' }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    for (let tries = 0; !(await fetch(`${SERVER}/api/health`).catch(() => null)); tries += 1) {
      if (tries === 100) throw new Error('The server does not start');
      await sleep(200);
    }
    const pilots: Pilot[] = [];
    for (let i = 0; i < PILOTS; i += 1) {
      const sender = { key: crypto.randomBytes(32).toString('base64url'), address: `10.0.0.${i + 1}` };
      const { user } = await post<{ user: Pilot }>('/auth', {}, sender);
      pilots.push({ ...user, ...sender });
    }
    // Room for runs that were flown in no time.
    await prisma.user.updateMany({ data: { airtimeSeconds: 3600 } });

    const load = await processorLoad();
    const rows: { players: number; everyone: string; sending: string }[] = [];
    for (const players of PLAYERS) {
      const sockets = Array.from({ length: players }, () => io(SERVER, { forceNew: true, transports: ['websocket'] }));
      await Promise.all(sockets.map((socket) => new Promise<void>((done) => socket.once('connect', done))));
      const everyone: number[] = [];
      const sending: number[] = [];
      for (const pilot of pilots) {
        const { tickets: [ticket] } = await post<{ tickets: { id: string; seed: number }[] }>('/tickets', { count: 1 }, pilot);
        const setup = { rules: RULES_VERSION, seed: ticket.seed, width: 1280, height: 800, shieldLevel: 1, fuelLevel: 1, gold: false };
        const { ticks, steering } = fly({ ...setup, speedScale: 1, spawnScale: 1 });
        const heard = Promise.all(sockets.map((socket) => new Promise<number>((done) => {
          socket.once('runFinished', (run: { id: string }) => {
            if (run.id === pilot.publicId) done(performance.now());
          });
        })));
        const start = performance.now();
        await post('/user/sync', { ...setup, runId: ticket.id, ticks, steering }, pilot);
        const times = await heard;
        everyone.push(Math.max(...times) - start);
        sending.push(Math.max(...times) - Math.min(...times));
        await sleep(100);
      }
      for (const socket of sockets) socket.disconnect();
      rows.push({ players, everyone: spread(everyone), sending: spread(sending) });
    }

    const most = rows.at(-1)!;
    report(
      'live',
      `With ${most.players} players connected, all of them have a new score ${most.everyone.split(' (')[0]} after the run was sent (on one computer, so without the way through the internet).`,
      `
| Connected players | Until all of them have the new score | From the first to the last of them |
| ---: | ---: | ---: |
${rows.map((row) => `| ${row.players} | ${row.everyone} | ${row.sending} |`).join('\n')}

The clock starts when a finished run is sent to the server. In that time the server plays the run again, saves it, and tells every connected player. The first number is the median of ${PILOTS} runs, and nine of ten runs lie in the range behind it. Server, database, and players were on the same computer, so the time through the internet comes on top.

Measured on ${today()} by \`scripts/measure/live.ts\`: ${computer()}. Before it started, the processor was ${load} busy.`,
    );
  } finally {
    server.kill();
    await prisma.$executeRaw`TRUNCATE "User" CASCADE`;
    await prisma.$disconnect();
  }
}

void main();
