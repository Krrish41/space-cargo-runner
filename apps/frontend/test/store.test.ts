import { beforeEach, describe, expect, test, vi } from 'vitest';
import { MISSIONS, pilotRank, RULES_VERSION } from 'shared';
import { installBrowser, loadApp } from './setup';

let items: Map<string, string>;
beforeEach(() => {
  items = installBrowser();
});

test('damaged data in the browser is ignored instead of stopping the page', async () => {
  for (const profile of ['{"user":{}}', '{"user":{"username":"Ace","coins":"5","xp":0,"highScore":0},"shieldLevel":1,"fuelLevel":1}', 'null', '[1]', '{broken']) {
    items.set('scr:profile', profile);
    items.set('scr:pendingRuns', '[null,7,{"runId":"x"}]');
    const { useStore, runQueue, play } = await loadApp();
    expect(useStore.getState()).toMatchObject({ shieldLevel: 1, fuelLevel: 1, user: { coins: 0, xp: 0, highScore: 0 } });
    expect(typeof useStore.getState().user.username).toBe('string');
    expect(runQueue.all()).toEqual([]);
    play({ distance: 100, coins: 30 });
    expect(runQueue.all()).toHaveLength(1);
    items.clear();
  }
});

describe('a run', () => {
  test('starts with the upgraded hull and tank', async () => {
    const { useStore } = await loadApp();
    useStore.getState().applyProfile({ id: 'a', username: 'Ace', coins: 0, xp: 0, highScore: 0 }, { shieldLevel: 3, fuelLevel: 2 });
    useStore.getState().startRun();
    expect(useStore.getState()).toMatchObject({ gameState: 'PLAYING', health: 300, maxHealth: 300, fuel: 200, maxFuel: 200 });
  });

  test('is scored, queued and added to the pilot exactly once', async () => {
    const { useStore, runQueue, play } = await loadApp();
    play({ distance: 100, coins: 30, cargoCollected: 3, timeSurvived: 20 });
    const score = 100 + 30 * 10 + 3 * 25 + 20;
    const { lastRun, user, gameState, failureReason } = useStore.getState();
    expect([gameState, failureReason]).toEqual(['GAME_OVER', 'REASON: HULL COMPROMISED']);
    expect(lastRun).toMatchObject({ score, bestScore: score, coins: 30, cargoCollected: 3, unlocked: ['First Haul'], practice: false });
    expect(user).toMatchObject({ coins: 30, xp: Math.floor(score / 10), highScore: score });
    expect(runQueue.all()).toHaveLength(1);
    expect(runQueue.all()[0]).toMatchObject({ distance: 100, timeSurvived: 20, score, ticks: 600, steering: '' });
  });

  test('pays a mission bonus only the first time, also after a reload', async () => {
    const bonus = MISSIONS.find((mission) => mission.id === 'mission-cargo')!.bonusCoins;
    const first = await loadApp();
    first.play({ cargoCollected: 12 });
    expect(first.useStore.getState().user.coins).toBe(bonus);

    const second = await loadApp();
    second.play({ cargoCollected: 12 });
    expect(second.useStore.getState().user.coins).toBe(bonus);
    expect(second.useStore.getState().lastRun?.bonuses).toEqual([]);
  });

  test('leaves its best progress on the missions, also after a reload', async () => {
    const progress = async () => (await loadApp()).useStore.getState().missions.map((mission) => mission.progress);
    (await loadApp()).play({ distance: 300, cargoCollected: 4, timeSurvived: 35 });
    expect(await progress()).toEqual([300, 4, 35]);
    // A mission counts one run, so a second one does not add to the first.
    (await loadApp()).play({ distance: 200, cargoCollected: 5, timeSurvived: 20 });
    expect(await progress()).toEqual([300, 5, 35]);
    for (const damaged of ['many', '-3', '99999', 'Infinity']) {
      items.set('missionBest:mission-cargo', damaged);
      expect((await progress())[1]).toBe(0);
    }
  });

  test('that does not count gives nothing and keeps the missions open', async () => {
    const { useStore, runQueue, play } = await loadApp();
    play({ distance: 900, coins: 200, cargoCollected: 12 }, false);
    const { user, lastRun, missions } = useStore.getState();
    expect(user).toMatchObject({ coins: 0, xp: 0, highScore: 0 });
    expect(lastRun).toMatchObject({ practice: true, bonuses: [] });
    expect(missions.every((mission) => !mission.completed)).toBe(true);
    expect(runQueue.all()).toEqual([]);
  });

  test('does not re-render the HUD when nothing visible changed', async () => {
    const { useStore } = await loadApp();
    const status = { distance: 5, timeSurvived: 1, coinsCollected: 0, cargoCollected: 0, health: 100, fuel: 98 };
    const { showStatus } = useStore.getState();
    showStatus({ ...status, activePowerUp: { type: 'Shield', secondsLeft: 3 } });
    const listener = vi.fn();
    useStore.subscribe(listener);
    showStatus({ ...status, activePowerUp: { type: 'Shield', secondsLeft: 3 } });
    expect(listener).not.toHaveBeenCalled();
    showStatus({ ...status, distance: 6, activePowerUp: { type: 'Shield', secondsLeft: 2 } });
    expect(listener).toHaveBeenCalledOnce();
    expect(useStore.getState()).toMatchObject({ distance: 6, activePowerUp: { secondsLeft: 2 } });
  });
});
test('damaged or blocked storage falls back to a new pilot', async () => {
  items.set('scr:profile', '{broken');
  items.set('scr:pendingRuns', '"text"');
  items.set('scr:tickets', '{"pilot":"p","rules":1}');
  const { useStore, runQueue, tickets } = await loadApp();
  expect(useStore.getState().user.coins).toBe(0);
  expect(runQueue.all()).toEqual([]);
  expect(tickets.missing('p')).toBe(10);
  items.set('scr:pendingRuns', '[{"runId":"old","distance":5}]'); // from a version without steering logs
  expect(runQueue.all()).toEqual([]);

  vi.stubGlobal('localStorage', new Proxy({}, { get: () => () => { throw new Error('blocked'); } }));
  const blocked = await loadApp();
  blocked.play({ distance: 10 });
  expect(blocked.useStore.getState().gameState).toBe('GAME_OVER');
  // Tickets and the key live in memory then, for as long as the page is open.
  blocked.tickets.add('p', RULES_VERSION, [{ id: 'a', seed: 1, speedScale: 1, spawnScale: 1 }]);
  expect(blocked.tickets.take('p')).toMatchObject({ id: 'a', counts: true });
  expect(blocked.tickets.missing('p')).toBe(10);
  const { pilotKey } = await import('../src/lib/pilotKey');
  expect(pilotKey()).toBe(pilotKey());
  expect(pilotKey()).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test('pilot rank grows with XP', () => {
  expect(pilotRank(0)).toEqual({ level: 1, progress: 0 });
  expect(pilotRank(99).level).toBe(1);
  expect(pilotRank(100)).toEqual({ level: 2, progress: 0 });
  expect(pilotRank(250)).toEqual({ level: 2, progress: 50 });
});
