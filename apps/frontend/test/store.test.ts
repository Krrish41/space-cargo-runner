import { beforeEach, describe, expect, test, vi } from 'vitest';
import { MISSIONS, pilotRank } from 'shared';
import { installBrowser, loadApp } from './setup';

let items: Map<string, string>;
beforeEach(() => {
  items = installBrowser();
});

describe('a run', () => {
  test('starts with the upgraded hull and tank', async () => {
    const { useStore } = await loadApp();
    useStore.getState().applyProfile({ id: 'a', username: 'Ace', coins: 0, xp: 0, highScore: 0 }, { shieldLevel: 3, fuelLevel: 2 });
    useStore.getState().startRun();
    expect(useStore.getState()).toMatchObject({ gameState: 'PLAYING', health: 300, maxHealth: 300, fuel: 200, maxFuel: 200 });
  });

  test('is scored, queued and added to the pilot exactly once', async () => {
    const { useStore, runQueue } = await loadApp();
    const { startRun, collect, finishRun } = useStore.getState();
    startRun();
    collect(30, 3);
    finishRun(100, 20);
    const score = 100 + 30 * 10 + 3 * 25 + 20;
    const { lastRun, user } = useStore.getState();
    expect(lastRun).toMatchObject({ score, bestScore: score, coins: 30, cargoCollected: 3, unlocked: ['First Haul'] });
    expect(user).toMatchObject({ coins: 30, xp: Math.floor(score / 10), highScore: score });
    expect(runQueue.all()).toHaveLength(1);
    expect(runQueue.all()[0]).toMatchObject({ distance: 100, timeSurvived: 20, score });
  });

  test('pays a mission bonus only the first time, also after a reload', async () => {
    const bonus = MISSIONS.find((mission) => mission.id === 'mission-cargo')!.bonusCoins;
    const first = await loadApp();
    first.useStore.getState().startRun();
    first.useStore.getState().collect(0, 12);
    first.useStore.getState().finishRun(10, 10);
    expect(first.useStore.getState().user.coins).toBe(bonus);

    const second = await loadApp();
    second.useStore.getState().startRun();
    second.useStore.getState().collect(0, 12);
    second.useStore.getState().finishRun(10, 10);
    expect(second.useStore.getState().user.coins).toBe(bonus);
    expect(second.useStore.getState().lastRun?.bonuses).toEqual([]);
  });

  test('ignores damage and fuel loss once it is over', async () => {
    const { useStore } = await loadApp();
    const { startRun, damageShip, drainFuel } = useStore.getState();
    startRun();
    damageShip(100, 'first');
    drainFuel(500, 'second');
    expect(useStore.getState()).toMatchObject({ gameState: 'GAME_OVER', failureReason: 'first', fuel: 100 });
  });

  test('does not re-render the HUD when nothing visible changed', async () => {
    const { useStore } = await loadApp();
    const { setProgress, setActivePowerUp } = useStore.getState();
    setProgress(5, 1);
    setActivePowerUp({ type: 'Shield', secondsLeft: 3 });
    const listener = vi.fn();
    useStore.subscribe(listener);
    setProgress(5, 1);
    setActivePowerUp({ type: 'Shield', secondsLeft: 3 });
    expect(listener).not.toHaveBeenCalled();
    setProgress(6, 1);
    expect(listener).toHaveBeenCalledOnce();
  });
});

test('damaged or blocked storage falls back to a new pilot', async () => {
  items.set('scr:profile', '{broken');
  items.set('scr:pendingRuns', '"text"');
  const { useStore, runQueue } = await loadApp();
  expect(useStore.getState().user.coins).toBe(0);
  expect(runQueue.all()).toEqual([]);

  vi.stubGlobal('localStorage', new Proxy({}, { get: () => () => { throw new Error('blocked'); } }));
  const blocked = await loadApp();
  blocked.useStore.getState().startRun();
  blocked.useStore.getState().finishRun(10, 5);
  expect(blocked.useStore.getState().gameState).toBe('GAME_OVER');
});

test('pilot rank grows with XP', () => {
  expect(pilotRank(0)).toEqual({ level: 1, progress: 0 });
  expect(pilotRank(99).level).toBe(1);
  expect(pilotRank(100)).toEqual({ level: 2, progress: 0 });
  expect(pilotRank(250)).toEqual({ level: 2, progress: 50 });
});
