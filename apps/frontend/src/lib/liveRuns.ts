import type { FeedItem } from 'shared';
import { BACKEND_URL } from './config';

/** After this time without a touch or a key, nobody is in front of the screen. */
export const AWAY_MS = 10 * 60_000;

/**
 * Says when somebody, anywhere, has finished a run. An open connection keeps the server busy, so there
 * is one only while somebody is looking at the page. `onBack` is called whenever the connection is there
 * again, because the runs from the time in between never arrived.
 */
export async function followRuns(onRun: (run: FeedItem) => void, onBack: () => void): Promise<void> {
  const { io } = await import('socket.io-client');
  // Only a real WebSocket: the other kind of connection is many requests, and they could reach different instances of the server.
  const socket = io(BACKEND_URL, { autoConnect: false, transports: ['websocket'], reconnectionDelay: 2000, reconnectionDelayMax: 30_000 });
  let before = false;
  socket.on('runFinished', onRun);
  socket.on('connect', () => {
    if (before) onBack();
    before = true;
  });

  let lastSign = Date.now();
  const check = () => {
    const looking = document.visibilityState === 'visible' && Date.now() - lastSign < AWAY_MS;
    if (looking && !socket.active) socket.connect();
    if (!looking && socket.active) socket.disconnect();
  };
  const onSign = () => {
    lastSign = Date.now();
    check();
  };
  for (const sign of ['pointerdown', 'pointermove', 'keydown']) window.addEventListener(sign, onSign, { passive: true });
  document.addEventListener('visibilitychange', onSign);
  setInterval(check, 60_000);
  check();
}
