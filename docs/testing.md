# Testing

`npm test` runs the unit, API, and browser tests. It needs Node 22 or newer, Docker, and Edge (Windows) or Chrome (Linux, macOS).

| Command | What it checks | Needs |
| :--- | :--- | :--- |
| `npm run typecheck` | Types of the backend, the frontend, and the browser tests | |
| `npm run lint` | Frontend code | |
| `npm run test:unit` | Rules of a run, store, run queue, sign-in, and retries, with a fake server | |
| `npm run test:api` | Every API route against a real Postgres | `npm run test:db` first |
| `npm run test:e2e` | The game in a real browser, with the real backend | `npm run test:db` first |
| `npm run test:contracts` | The reward contract | |

On Windows, `typecheck` fails with `EPERM` while a backend from this folder is running, because it holds a file that Prisma wants to replace.

GitHub Actions runs all of them on each pull request and before each deploy (`.github/workflows/ci.yml`). A failing test stops the deploy.

## Ports and containers

These belong to this project only, so it can run next to other projects.

| Port | Used by |
| :--- | :--- |
| 5190 | `npm run dev:frontend` |
| 5191 | `npm run preview:frontend` |
| 3001 | `npm run dev:backend` |
| 5192, 3191, 8591 | Browser tests: site, backend, fake blockchain node |
| 55439 | Test Postgres, container `space-cargo-runner-test-pg` |

`npm run test:db` starts the container if nothing answers on 55439, and creates the databases `scr_test` and `scr_e2e_test`. To remove it: `docker rm -f space-cargo-runner-test-pg`.

The API tests empty every table first. They never read `DATABASE_URL` from your `.env`, and they refuse any database whose name does not end in `_test`.

## Browser tests

The tests in `e2e/` use a separate build (`dist-e2e`, made with `VITE_E2E=1`). Only that build has `window.__scr`, which gives a test the running game and the store. The published site does not have it.

- `game.spec.ts`: steering, HUD, drawing, pause, resizing, crash and restart, and that a run needs no new graphics programs.
- `server.spec.ts`: real runs, flown by `autopilot.ts`, are accepted and credited once, also after a lost answer or a sleeping server; tickets, upgrades, leaderboard, live feed, admin panel.
- `wallet.spec.ts`: linking and withdrawing with a fake wallet that signs with a real key, also on the wrong network and with admin approval. No request reaches the real chain.
- `offline.spec.ts`: a second visit without a connection.
- `mobile.spec.ts`: touch, and that every button can be reached and no text runs off the screen. It does this on small phones, phones with a notch, both also held sideways, and on a tablet.

After a failure, `npx playwright show-trace test-results/<test>/trace.zip` replays what happened. On GitHub, the page of the run names the failed test, and the file `playwright-report` there has the recording of its second try.

## Check by hand

A fake wallet cannot show how a real wallet app behaves. After a change in `apps/frontend/src/wallet`, link once with the MetaMask extension and once inside the MetaMask app on a phone. Use a MetaMask that does not know the game's network yet, as new players do.

Last done on 28 December 2026 with MetaMask 13.61.1 for Chrome, the real contract, and a local chain: link, cancel, withdraw, admin approval, and a wallet on another network all work. The phone app was not tested.
