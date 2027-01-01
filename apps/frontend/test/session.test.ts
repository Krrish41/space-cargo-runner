import { beforeEach, describe, expect, test, vi } from 'vitest';
import { RULES_VERSION } from 'shared';
import { formatTimeLeft, seasonName } from '../src/lib/format';
import type { PendingRun } from '../src/lib/runQueue';
import { installBrowser, loadApp } from './setup';

/** What the page listens to on the live connection, by the name of the event. */
const live = new Map<string, (data?: unknown) => void>();
const socket = {
  active: false,
  on: (event: string, heard: (data?: unknown) => void) => void live.set(event, heard),
  connect() {
    socket.active = true;
    live.get('connect')!();
  },
  disconnect() {
    socket.active = false;
  },
};
vi.mock('socket.io-client', () => ({ io: () => socket }));

type Reply = { status: number; body: unknown } | 'no answer';
type Handler = (path: string, body: Record<string, unknown>) => Reply;

const pilot = (coins = 0) => ({ id: 'user-1', publicId: 'public-1', username: 'Ace', coins, xp: 0, highScore: 0, ship: { shieldLevel: 1, fuelLevel: 1 } });
const ok = (user: unknown): Reply => ({ status: 200, body: { success: true, user } });

let sent: PendingRun[];
let keys: Set<string | null>;
const PUBLIC = ['/api/config', '/api/feed', '/api/leaderboard'];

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

describe('the open leaderboard', () => {
  const entry = (id: string, highScore: number) => ({ id, username: id, highScore });
  let asked: string[];

  /** Signs in and opens the board. Afterwards `boards` can change what the server answers. */
  async function openBoard(boards: Record<string, unknown>) {
    asked = [];
    serve(() => ok(pilot()));
    const { fetch } = globalThis;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname !== '/api/leaderboard') return fetch(url, init);
      const period = searchParams.get('period')!;
      // The start page asks for this one by itself.
      if (period !== 'allTime') asked.push(period);
      return new Response(JSON.stringify({ success: true, period, ...(boards[period] as object) }));
    });
    const app = await loadApp();
    await app.session.connect();
    await vi.waitFor(() => expect(live.has('runFinished')).toBe(true));
    app.useStore.getState().setGameState('LEADERBOARD');
    await app.session.loadLeaderboard();
    const scores = () => app.useStore.getState().topRunners?.map(({ id, highScore }) => [id, highScore]);
    const finish = (id: string, highScore: number, season = 202612) => live.get('runFinished')!({ id, username: id, xp: 1, highScore, season });
    return { app, scores, finish };
  }
  beforeEach(() => {
    live.clear();
    socket.active = false;
  });

  test('moves with every new run, without asking the server again', async () => {
    const season = { id: 202612, secondsLeft: 60, lastWinner: null };
    const { app, scores, finish } = await openBoard({ season: { season, leaderboard: [entry('a', 500), entry('b', 300)] } });
    finish('c', 300); // as good as b, but later
    finish('b', 100); // worse than before
    expect(scores()).toEqual([['a', 500], ['b', 300], ['c', 300]]);
    finish('c', 900);
    expect(scores()).toEqual([['c', 900], ['a', 500], ['b', 300]]);
    for (let i = 0; i < 9; i += 1) finish(`d${i}`, 400);
    expect(scores()).toHaveLength(10);
    expect(scores()?.at(-1)).toEqual(['d7', 400]);
    expect(asked).toEqual(['season']);
    expect(app.useStore.getState().liveFeed).toHaveLength(8);
  });

  test('is loaded again after a break in the connection, and when a new season has begun', async () => {
    const old = { season: { id: 202612, secondsLeft: 1, lastWinner: null }, leaderboard: [entry('a', 500)] };
    const boards: Record<string, unknown> = { season: old };
    const { app, scores, finish } = await openBoard(boards);
    boards.season = { ...old, leaderboard: [entry('missed', 700), entry('a', 500)] };
    live.get('connect')!();
    await vi.waitFor(() => expect(scores()).toHaveLength(2));

    boards.season = { season: { id: 202701, secondsLeft: 9, lastWinner: entry('missed', 700) }, leaderboard: [entry('b', 50)] };
    finish('b', 50, 202701);
    expect(scores(), 'the run of the new season is not put on the old board').toEqual([['missed', 700], ['a', 500]]);
    await vi.waitFor(() => expect(scores()).toEqual([['b', 50]]));
    expect(app.useStore.getState().season?.id).toBe(202701);

    app.useStore.getState().setGameState('MENU');
    finish('c', 60, 202702);
    live.get('connect')!();
    expect(asked, 'nobody looks at the board now').toHaveLength(3);
  });

  test('says that it cannot load when an old server answers with another board', async () => {
    const { app } = await openBoard({ season: { period: 'allTime', leaderboard: [entry('a', 500)] } });
    expect(app.useStore.getState()).toMatchObject({ topRunners: null, leaderboardError: true });
  });
});

test('the time left in a season is given in the unit that fits', () => {
  expect([31 * 86_400, 2 * 86_400, 2 * 86_400 - 1, 7200, 7199, 60, 1].map(formatTimeLeft))
    .toEqual(['31 days', '2 days', '47 hours', '2 hours', '119 minutes', '1 minute', '1 minute']);
  expect([202601, 202612].map(seasonName)).toEqual(['January', 'December']);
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
