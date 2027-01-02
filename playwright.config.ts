import { defineConfig, devices } from '@playwright/test';
import {
  E2E_ADMIN_PASSWORD, E2E_BACKEND_PORT, E2E_BACKEND_URL, E2E_CHAIN_PORT, E2E_DATABASE_URL, E2E_SITE_PORT, E2E_SITE_URL,
} from './scripts/test-env.mjs';

// Uses the browser that is already installed: Edge on Windows, Chrome elsewhere.
// E2E_BROWSER=webkit takes the engine of Safari and of the browsers on an iPhone.
const browser = process.env.E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome');
const webkit = browser === 'webkit';
const engine = webkit
  ? { browserName: 'webkit' as const }
  : { channel: browser, launchOptions: { args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] } };

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/setup.ts',
  // The game renders in software here, so too many pages at once would starve each other.
  workers: 3,
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 8000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E_SITE_URL,
    serviceWorkers: 'block',
    ...engine,
    // Recording every test slows a small machine down, and a failed test runs twice there anyway.
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } }, testIgnore: 'mobile.spec.ts' },
    { name: 'phone', use: devices[webkit ? 'iPhone 15' : 'Pixel 7'], testMatch: 'mobile.spec.ts' },
  ],
  webServer: [
    {
      command: `node e2e/fake-chain.mjs ${E2E_CHAIN_PORT}`,
      port: E2E_CHAIN_PORT,
    },
    {
      command: 'npm --workspace backend run start:test',
      url: `${E2E_BACKEND_URL}/api/health`,
      env: {
        PORT: String(E2E_BACKEND_PORT),
        DATABASE_URL: E2E_DATABASE_URL,
        ADMIN_PASSWORD: E2E_ADMIN_PASSWORD,
        ADMIN_TOKEN_SECRET: 'e2e-secret',
        RPC_URL: `http://127.0.0.1:${E2E_CHAIN_PORT}`,
        EXPLORER_URL: `http://127.0.0.1:${E2E_CHAIN_PORT}`,
        CHAIN_ID: '34',
        // A well-known development key. It holds nothing.
        GAME_SERVER_PRIVATE_KEY: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
      },
    },
    {
      command: `npm --workspace frontend run build:test && npm --workspace frontend run preview -- --outDir dist-e2e --host 127.0.0.1 --port ${E2E_SITE_PORT}`,
      url: E2E_SITE_URL,
      env: { VITE_BACKEND_URL: E2E_BACKEND_URL, VITE_E2E: '1' },
    },
  ],
});
