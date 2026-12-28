import { lazy, StrictMode, Suspense, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/orbitron/latin-400.css';
import '@fontsource/orbitron/latin-700.css';
import '@fontsource/orbitron/latin-900.css';
import './index.css';
import App from './App';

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

// After a new release the old chunk files are gone. Reload once to pick up the new ones.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'scr:reloadedForUpdate';
  if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 60_000) return;
  sessionStorage.setItem(key, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
