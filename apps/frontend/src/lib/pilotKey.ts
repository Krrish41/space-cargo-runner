import { storage } from './storage';

const KEY = 'scr:key';
let current: string | null = null;

function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * The password of this browser's pilot: random, made here, and stored before it is
 * ever sent, so a lost answer cannot lock anyone out. The server keeps only a hash.
 */
export function pilotKey(): string {
  current = storage.get(KEY) ?? current;
  if (!current) {
    current = newKey();
    storage.set(KEY, current);
  }
  return current;
}