import { RULES_VERSION } from 'shared';
import type { RunTotals } from 'shared';
import { vi } from 'vitest';

/** The few browser features the store and the session need. */
export function installBrowser() {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { hostname: 'localhost' } }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  return items;
}

/** Fresh copies of the modules, as after a page reload. */
export async function loadApp() {
  vi.resetModules();
  const { useStore } = await import('../src/store/useStore');
  const session = await import('../src/lib/session');
  const { runQueue, newRunId } = await import('../src/lib/runQueue');
  const { tickets } = await import('../src/lib/tickets');

  /** Starts and ends a run with this result, as the game scene would. */
  const play = (totals: Partial<RunTotals>, counts = true) => {
    useStore.getState().startRun();
    useStore.getState().finishRun({
      totals: { distance: 0, coins: 0, cargoCollected: 0, timeSurvived: 0, ...totals },
      failure: 'REASON: HULL COMPROMISED',
      counts,
      record: { runId: newRunId(), rules: RULES_VERSION, seed: 1, width: 1280, height: 800, shieldLevel: 1, fuelLevel: 1, gold: false, ticks: 600, steering: '' },
    });
  };
  return { useStore, session, runQueue, tickets, play };
}