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
- The browser's key is the password of a pilot. The pilot `id` proves nothing, but public answers still contain only `publicId`.
- The rules of a run are in `packages/shared/src/sim.ts`. After a change, raise `RULES_VERSION`, keep the version before it playable (`OLDEST_RULES`), and copy the file to `apps/backend/src/lib/sim.ts`. No clock, `Math.random`, or `Math.sin` in it: browser and server must get the same result.
- A change to the score formula or the wallet message goes into both copies: `packages/shared/src/scoring.ts` and `apps/backend/src/lib`.
- Everything the scene draws comes from one texture, made in `Preloader.ts`. A second one brings back short stops during play.
- A new part of Phaser must be added to `apps/frontend/phaser-lite.js`, or the published game breaks while development works.
- Never sign a withdrawal for a second wallet, and never give credits back once it is signed. Signatures cannot be taken back.
- The backend must not import from `packages/shared`. Render builds its folder alone.
- Keep `@openzeppelin/contracts` at 5.0.0. The deployed contract was built with it, and newer versions do not compile for its EVM version.
- Never put `--accept-data-loss` back into the backend build.
- Tests use `scr_test` and `scr_e2e_test`, never the database in `.env`.
