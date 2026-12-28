import { beforeEach, expect, test, vi } from 'vitest';
import type { PendingRun } from '../src/lib/runQueue';
import { installBrowser, loadApp } from './setup';

vi.mock('socket.io-client', () => ({ io: () => ({ on: () => undefined }) }));

type Reply = { status: number; body: unknown } | 'no answer';
type Handler = (path: string, body: Record<string, unknown>) => Reply;

const pilot = (coins = 0) => ({ id: 'user-1', username: 'Ace', coins, xp: 0, highScore: 0, ship: { shieldLevel: 1, fuelLevel: 1 } });
const ok = (user: unknown): Reply => ({ status: 200, body: { success: true, user } });

let sent: PendingRun[];

/** Answers like the server. `sync` decides what happens to a finished run. */
function serve(sync: Handler, auth: Handler = () => ok(pilot())) {
  sent = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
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

function play(app: Awaited<ReturnType<typeof loadApp>>, distance: number) {
  app.useStore.getState().startRun();
  app.useStore.getState().collect(10, 1);
  app.useStore.getState().finishRun(distance, 10);
}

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
