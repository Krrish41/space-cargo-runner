import { lazy, StrictMode, Suspense, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/chakra-petch/latin-500.css';
import '@fontsource/chakra-petch/latin-700.css';
import '@fontsource/orbitron/latin-700.css';
import '@fontsource/orbitron/latin-900.css';
import './index.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { loadPictures } from './game/sprites';
import { useStore } from './store/useStore';

const AdminApp = lazy(() => import('./admin/AdminApp'));

// Two pages are all there is: the game, and the admin panel at #/admin.
const subscribeToHash = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const isAdminPage = () => /^#\/?admin\b/.test(window.location.hash);

export function Root() {
  if (!useSyncExternalStore(subscribeToHash, isAdminPage)) return <App />;
  return (
    <Suspense fallback={null}>
      <AdminApp />
    </Suspense>
  );
}

// After a new release the old chunk files are gone. Reload once to pick up the new ones, but never throw away a run.
window.addEventListener('vite:preloadError', (event) => {
  if (['PLAYING', 'PAUSED'].includes(useStore.getState().gameState)) return;
  const key = 'scr:reloadedForUpdate';
  if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 60_000) return;
  sessionStorage.setItem(key, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

if (!isAdminPage()) void loadPictures();

// Keeps the game files for the next visit (src/sw.js). The dev server has no such file.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary message="Something went wrong on this page. Your saved runs are not lost.">
      <Root />
    </ErrorBoundary>
  </StrictMode>,
);
