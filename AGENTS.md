# Space Cargo Runner

Browser game (React, Phaser) with an Express and Postgres backend. npm workspaces: `apps/frontend`, `apps/backend`, `packages/shared`, `packages/contracts`.

## Read first

- `docs/architecture.md`: how the parts work together, and what the server trusts.
- `docs/testing.md`: test commands, and the ports and container names of this project.

## Before you push

A push to `main` publishes the site, and Render rebuilds the live backend and updates the live database.

Run `npm run typecheck`, `npm run lint`, and `npm test`. After a change in `packages/contracts`, also run `npm run test:contracts`.

## Rules

- Other projects run on this PC at the same time. Use only the ports in `docs/testing.md`, and stop only containers named `space-cargo-runner-*`.
- The pilot `id` is a secret. Public answers contain `publicId`.
- A change to the score formula or the wallet message goes into both copies: `packages/shared/src/scoring.ts` and `apps/backend/src/lib`.
- A change to speed, spawn rate, or credits in `MainScene.ts` also needs new limits in `apps/backend/src/lib/runs.ts`. Otherwise the server refuses honest runs.
- The backend must not import from `packages/shared`. Render builds its folder alone.
- Keep `@openzeppelin/contracts` at 5.0.0. The deployed contract was built with it, and newer versions do not compile for its EVM version.
- Never put `--accept-data-loss` back into the backend build.
- Tests use `scr_test` and `scr_e2e_test`, never the database in `.env`.
