const PROD_BACKEND = 'https://space-cargo-api.vercel.app';

function resolveBackendUrl(): string {
  const fromEnv = import.meta.env.VITE_BACKEND_URL as string | undefined;
  if (fromEnv) return fromEnv;
  // Env var missing: only use localhost when actually developing locally.
  if (typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    return 'http://localhost:3001';
  }
  return PROD_BACKEND;
}

export const BACKEND_URL = resolveBackendUrl();

/** A sleeping server needs a few seconds, and in the worst case much longer. After this time nothing comes any more. */
export const ANSWER_TIMEOUT_MS = 90_000;
