/**
 * Gets the throwaway test databases ready: `npm run test:db`.
 *
 * Uses the Postgres on 127.0.0.1:55439 if one answers there (CI starts its own),
 * otherwise it starts the Docker container "space-cargo-runner-test-pg".
 */
import { execFileSync, execSync } from 'node:child_process';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { API_DATABASE_URL, E2E_DATABASE_URL } from './test-env.mjs';

const CONTAINER = 'space-cargo-runner-test-pg';
const { hostname, port } = new URL(API_DATABASE_URL);

const answers = () =>
  new Promise((resolve) => {
    const socket = net.connect(Number(port), hostname);
    socket.once('connect', () => resolve(true)).once('error', () => resolve(false));
    socket.once('close', () => socket.destroy());
    socket.setTimeout(1000, () => resolve(false));
  }).finally(() => undefined);

const docker = (...args) => execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

if (!(await answers())) {
  const exists = docker('ps', '-a', '--filter', `name=^${CONTAINER}$`, '--format', '{{.Names}}') === CONTAINER;
  if (exists) docker('start', CONTAINER);
  else {
    docker(
      'run', '-d', '--name', CONTAINER, '--memory', '256m', '-p', `127.0.0.1:${port}:5432`,
      '-e', 'POSTGRES_PASSWORD=test', '-e', 'POSTGRES_DB=scr_test', 'postgres:16-alpine',
    );
  }
}

for (const url of [API_DATABASE_URL, E2E_DATABASE_URL]) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // Also creates the database when it does not exist yet.
      execSync('npm --workspace backend exec -- prisma db push', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
      break;
    } catch (error) {
      if (attempt === 10) throw error;
      await sleep(1000); // Postgres needs a few seconds after its first start.
    }
  }
  console.log(`ready: ${new URL(url).pathname.slice(1)}`);
}
process.exit(0);
