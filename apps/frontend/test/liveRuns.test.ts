import { beforeEach, expect, test, vi } from 'vitest';
import { installBrowser } from './setup';

const heard = new Map<string, () => void>();
const socket = {
  active: false,
  on: (event: string, listener: () => void) => void heard.set(event, listener),
  connect: vi.fn(() => void (socket.active = true)),
  disconnect: vi.fn(() => void (socket.active = false)),
};
vi.mock('socket.io-client', () => ({ io: () => socket }));

beforeEach(() => {
  installBrowser();
  vi.useFakeTimers();
  vi.clearAllMocks();
  socket.active = false;
});

async function follow() {
  const { followRuns, AWAY_MS } = await import('../src/lib/liveRuns');
  const onBack = vi.fn();
  await followRuns(vi.fn(), onBack);
  const show = (visibilityState: string) => {
    Object.assign(document, { visibilityState });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  return { AWAY_MS, onBack, show };
}

test('there is a live connection only while the page can be seen', async () => {
  const { show } = await follow();
  expect(socket.active).toBe(true);
  show('hidden');
  expect(socket.active).toBe(false);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(socket.active).toBe(false);
  show('visible');
  expect(socket.active).toBe(true);
  expect(socket.connect).toHaveBeenCalledTimes(2);
});

test('a page that nobody touches lets go of the connection, and the first touch brings it back', async () => {
  const { AWAY_MS } = await follow();
  await vi.advanceTimersByTimeAsync(AWAY_MS - 60_000);
  window.dispatchEvent(new Event('keydown'));
  await vi.advanceTimersByTimeAsync(AWAY_MS - 60_000);
  expect(socket.active).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(socket.active).toBe(false);
  window.dispatchEvent(new Event('pointermove'));
  expect(socket.active).toBe(true);
});

test('what was missed is asked for after every new connection, but not after the first', async () => {
  const { onBack } = await follow();
  heard.get('connect')!();
  expect(onBack).not.toHaveBeenCalled();
  heard.get('connect')!();
  expect(onBack).toHaveBeenCalledTimes(1);
});
