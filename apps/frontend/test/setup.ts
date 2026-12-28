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
  return items;
}

/** Fresh copies of the modules, as after a page reload. */
export async function loadApp() {
  vi.resetModules();
  const { useStore } = await import('../src/store/useStore');
  const session = await import('../src/lib/session');
  const { runQueue } = await import('../src/lib/runQueue');
  return { useStore, session, runQueue };
}
