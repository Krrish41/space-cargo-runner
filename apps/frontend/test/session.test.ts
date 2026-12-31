import { beforeEach, expect, test, vi } from 'vitest';
import { RULES_VERSION } from 'shared';
import type { PendingRun } from '../src/lib/runQueue';
import { installBrowser, loadApp } from './setup';

vi.mock('socket.io-client', () => ({ io: () => ({ on: () => undefined }) }));

type Reply = { status: number; body: unknown } | 'no answer';
type Handler = (path: string, body: Record<string, unknown>) => Reply;

const pilot = (coins = 0) => ({ id: 'user-1', publicId: 'public-1', username: 'Ace', coins, xp: 0, highScore: 0, ship: { shieldLevel: 1, fuelLevel: 1 } });
const ok = (user: unknown): Reply => ({ status: 200, body: { success: true, user } });

let sent: PendingRun[];
let keys: Set<string | null>;
const PUBLIC = ['/api/config', '/api/feed'];

const TICKETS = [1, 2, 3].map((seed) => ({ id: `ticket-${seed}`, seed, speedScale: 1, spawnScale: 1 }));

/** Answers like the server. `sync` decides what happens to a finished run. */
function serve(sync: Handler, auth: Handler = () => ok(pilot())) {
  sent = [];
  keys = new Set();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (!PUBLIC.includes(path)) keys.add(new Headers(init?.headers).get('authorization'));
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    let reply: Reply = { status: 200, body: { success: true, config: {}, feed: [] } };
    if (path === '/api/auth') reply = auth(path, body);
    if (path === '/api/user/sync') {
      sent.push(body);
      reply = sync(path, body);
    }
    if (reply === 'no answer') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
}

const play = (app: Awaited<ReturnType<typeof loadApp>>, distance: number) => app.play({ distance, coins: 10, cargoCollected: 1, timeSurvived: 10 });

beforeEach(() => {
  installBrowser();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

test('runs played offline are sent oldest first once the server answers', async () => {
  let awake = false;
  serve(() => ok(pilot(10 * sent.length)), () => (awake ? ok(pilot()) : 'no answer'));
  const app = await loadApp();
  await app.session.connect();
  expect(app.useStore.getState().connection).toBe('offline');
  play(app, 100);
  play(app, 200);
  expect(app.useStore.getState().user.coins).toBe(20);

  awake = true;
  await vi.advanceTimersByTimeAsync(5000); // the first automatic retry
  await vi.waitFor(() => expect(app.runQueue.all()).toEqual([]));
  expect(sent.map((run) => run.distance)).toEqual([100, 200]);
  expect(app.useStore.getState()).toMatchObject({ connection: 'online', user: { coins: 20 } });
});

test('a run whose answer was lost is sent again with the same id', async () => {
  serve(() => (sent.length === 1 ? 'no answer' : ok(pilot(10))));
  const app = await loadApp();
  await app.session.connect();
  play(app, 100);
  await app.session.flushRuns();
  expect(app.runQueue.all()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(5000);
  await vi.waitFor(() => expect(app.runQueue.all()).toEqual([]));
  expect(sent).toHaveLength(2);
  expect(sent[0].runId).toBe(sent[1].runId);
});

test('a refused run does not block the next one, a busy server keeps both', async () => {
  serve((_path, body) => (body.distance === 100 ? { status: 400, body: { success: false, message: 'no' } } : ok(pilot(10))));
  const refused = await loadApp();
  play(refused, 100);
  play(refused, 200);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await refused.session.connect();
  expect(sent.map((run) => run.distance)).toEqual([100, 200]);
  expect(refused.runQueue.all()).toEqual([]);

  serve(() => ({ status: 503, body: { success: false, message: 'maintenance' } }));
  const busy = await loadApp();
  play(busy, 300);
  await busy.session.connect();
  expect(busy.runQueue.all()).toHaveLength(1);
  expect(busy.useStore.getState().connection).toBe('online');
});

test('an action explains why it failed and changes nothing', async () => {
  serve(() => ok(pilot()), () => ok(pilot(1000)));
  const app = await loadApp();
  expect(await app.session.upgradeShip('shield')).toMatch(/not reachable/);
  await app.session.connect();
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: false, message: 'Not enough credits' }), { status: 400 }));
  expect(await app.session.upgradeShip('shield')).toBe('Not enough credits');
  expect(app.useStore.getState()).toMatchObject({ shieldLevel: 1, user: { coins: 1000 } });
});

test('an upgrade says which level it starts from, so that a repeat does not buy twice', async () => {
  serve(() => ok(pilot()), () => ok({ ...pilot(1000), ship: { shieldLevel: 3, fuelLevel: 2 } }));
  const app = await loadApp();
  await app.session.connect();
  const bodies: unknown[] = [];
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    throw new TypeError('Failed to fetch');
  });
  await app.session.upgradeShip('shield');
  await app.session.upgradeShip('fuel');
  expect(bodies).toMatchObject([{ stat: 'shield', level: 3 }, { stat: 'fuel', level: 2 }]);
});

test('every request carries the same key, which is stored before it is sent', async () => {
  const items = installBrowser();
  serve(() => ok(pilot(10)), () => 'no answer');
  const app = await loadApp();
  await app.session.connect();
  const key = items.get('scr:key');
  serve(() => ok(pilot(10)));
  const reloaded = await loadApp();
  play(reloaded, 100);
  await reloaded.session.connect();
  expect([...keys]).toEqual([`Bearer ${key}`]);
});

test('tickets are used once, belong to one pilot, and run out offline', async () => {
  const withTickets = (rules: number): Reply => ({ status: 200, body: { success: true, user: pilot(), rules, tickets: TICKETS } });
  serve(() => ok(pilot()), () => withTickets(RULES_VERSION));
  const app = await loadApp();
  // Nobody has ever signed in here, so the server will take a run without a ticket.
  expect(app.tickets.take(undefined).counts).toBe(true);
  await app.session.connect();
  expect(app.tickets.take('another-pilot').counts).toBe(false);
  expect(TICKETS.map(() => app.tickets.take('public-1').id)).toEqual(['ticket-1', 'ticket-2', 'ticket-3']);
  expect(app.tickets.take('public-1').counts).toBe(false);

  serve(() => ok(pilot()), () => withTickets(RULES_VERSION + 1));
  const old = await loadApp();
  await old.session.connect();
  expect(old.useStore.getState().connection).toBe('outdated');
  expect(old.tickets.take('public-1').counts).toBe(false);
});

test('while an update is rolled out, runs follow the rules of the server that gave the ticket', async () => {
  const withTickets = (rules: number): Reply => ({ status: 200, body: { success: true, user: pilot(), rules, tickets: TICKETS } });
  serve(() => ok(pilot()), () => withTickets(RULES_VERSION - 1));
  const app = await loadApp();
  await app.session.connect();
  expect(app.useStore.getState().connection).toBe('online');
  expect(app.tickets.take('public-1')).toMatchObject({ id: 'ticket-1', rules: RULES_VERSION - 1, counts: true });
  expect(app.tickets.missing('public-1')).toBe(10);

  // The server is new now. Its tickets replace the old ones.
  serve(() => ok(pilot()), () => withTickets(RULES_VERSION));
  await app.session.connect();
  expect(app.tickets.missing('public-1')).toBe(10 - TICKETS.length);
  expect(app.tickets.take('public-1').rules).toBe(RULES_VERSION);
});

test('a page that is too old asks for a reload and stops trying', async () => {
  let asked = 0;
  serve(() => ok(pilot()), () => {
    asked += 1;
    return { status: 426, body: { success: false, message: 'Reload the page.' } };
  });
  const app = await loadApp();
  await app.session.connect();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(app.useStore.getState().connection).toBe('outdated');
  expect(asked).toBe(1);
});
