# Testing

`npm test` runs the unit, API, and browser tests. It needs Node 22 or newer, Docker, and Edge (Windows) or Chrome (Linux, macOS).

| Command | What it checks | Needs |
| :--- | :--- | :--- |
| `npm run typecheck` | Types of the backend, the frontend, and the browser tests | |
| `npm run lint` | Frontend code | |
| `npm run test:unit` | Rules of a run, store, run queue, sign-in, and retries, with a fake server | |
| `npm run test:api` | Every API route against a real Postgres, and the entry for Vercel with a second server on the same database | `npm run test:db` first |
| `npm run test:e2e` | The game in a real browser, with the real backend | `npm run test:db` first |
| `npm run test:contracts` | The reward contract, and the script that deploys it | |

On Windows, `typecheck` fails with `EPERM` while a backend from this folder is running, because it holds a file that Prisma wants to replace.

GitHub Actions runs all of them on each pull request and before each deploy (`.github/workflows/ci.yml`), the browser tests in Chrome and in WebKit. A failing test stops the deploy.

## Ports and containers

These belong to this project only, so it can run next to other projects.

| Port | Used by |
| :--- | :--- |
| 5190 | `npm run dev:frontend` |
| 5191 | `npm run preview:frontend`, and the page that deploys the token contract |
| 3001 | `npm run dev:backend` |
| 5192, 3191, 8591 | Browser tests: site, backend, fake blockchain node |
| 3192 | Backend of `npm run measure:live` |
| 55439 | Test Postgres, container `space-cargo-runner-test-pg` |

`npm run test:db` starts the container if nothing answers on 55439, and creates the databases `scr_test` and `scr_e2e_test`. The scripts in [measurements.md](measurements.md) add `scr_measure_test`. To remove it: `docker rm -f space-cargo-runner-test-pg`.

The API tests empty every table first. They never read `DATABASE_URL` from your `.env`, and they refuse any database whose name does not end in `_test`.

## Browser tests

The tests in `e2e/` use a separate build (`dist-e2e`, made with `VITE_E2E=1`). Only that build has `window.__scr`, which gives a test the running game and the store. The published site does not have it.

- `dock.spec.ts`: the start page while the server sleeps, with saved, fresh, outdated and damaged records; the hangar without a graphics chip and with reduced motion; the launch, that the ship of the run takes over in its place, also in a pause, and the way back.
- `game.spec.ts`: steering, HUD, drawing, pause, resizing, crash and restart, that a run needs no new graphics programs, and that a locked ship does not look like a button.
- `server.spec.ts`: real runs, flown by `autopilot.ts`, are accepted and credited once, also after a lost answer or a sleeping server; missions and achievements in a browser that has forgotten them; a new release during a run, tickets, upgrades, a leaderboard that moves while it is open, live feed, admin panel, damaged data in the browser.
- `wallet.spec.ts`: linking and withdrawing with a fake wallet that signs with a real key. It copies what real ones do: MetaMask that does not know the network, the MetaMask app on Android that appears late, another account, a second wallet in the same browser, one that never answers, an iPad that says it is a Mac, a MacBook with a touch screen. Also a token contract that is missing or was replaced. No request reaches the real chain.
- `paints.spec.ts`: buying a paint with a fake wallet on a fake chain, too few SCR, a refused payment, a page that was closed after the payment, and the paint in the run and on the board.
- `offline.spec.ts`: a second visit without a connection.
- `readable.spec.ts`: every screen and state on a computer, a small laptop, a phone, and a phone held sideways. No text under 14 px, no result under 17 px, nothing to tap under 44 x 44 px, nothing cut off or taller than the screen, equal heights in a row. It saves a picture of each state in `test-results`, to be looked at.
- `mobile.spec.ts`: touch, sound, and that every button can be reached and no text runs off the screen. It does this on small phones, phones with a notch, both also held sideways, and on a tablet. The test writes the notch and the toolbar of the browser into the styles, because a computer has neither.

A browser without a graphics chip, as on GitHub, gets the still pictures of the hangar. Add `?dock` to the address of the test build to have the scene drawn there anyway. That is slow, so only the tests of the launch do it.

### iPhones

Browsers on an iPhone use WebKit, the engine of Safari. The browser tests run in it like this:

```bash
npx playwright install webkit
E2E_BROWSER=webkit npm run test:e2e
```

The first line is needed only once. In PowerShell, the second one is `$env:E2E_BROWSER = 'webkit'; npm run test:e2e`. Touch steering is left out, because WebKit does not let a test hold a finger down. A computer also cannot show what belongs to the phone itself: its sound, its keyboard, and the MetaMask app.

### After a failure

`npx playwright show-trace test-results/<test>/trace.zip` replays what happened. On GitHub, the page of the run names the failed test, and the file `playwright-report-chrome` or `playwright-report-webkit` there has the recording of its second try.

## Check by hand

A fake wallet cannot show how a real wallet app behaves. After a change in `apps/frontend/src/wallet`, link once with the MetaMask extension and once inside the MetaMask app on a phone. Use a MetaMask that does not know the game's network yet, as new players do. After a change in `packages/contracts/scripts/deploy.js`, open the page of that script once with the extension.

Last done, with a new wallet each time:

| Date | MetaMask | What was done |
| :--- | :--- | :--- |
| 29 December 2026 | 13.61.1 for Chrome, with the real contract on a local chain | Link, reload, add the network, withdraw, tokens arrive |
| 29 December 2026 | 8.23.0 for Android, in an emulator | Link with one tap, reload, find the pilot of this wallet again, add the network, open the payment window, cancel |
| 31 December 2026 | 13.61.1 for Chrome, on the page that deploys the contract | On a local chain: add the network, cancel, deploy, deploy again while the wallet is on another network. On SecureChain, with an empty wallet: open the payment window, cancel |
| 31 December 2026 | 13.61.1 for Chrome, with a copy of the live contract on a local chain | Link, reload, add the network, cancel, finish five old withdrawals one after the other, make a new one |
| 31 December 2026 | Chrome, on the live site and SecureChain | The first real withdrawal: 100 SCR, block 46305424 |

Not done yet: the MetaMask app on an iPhone, and buying a paint with a real wallet.

The Android app needs no phone: the Android emulator, the APK from MetaMask's GitHub releases, and `adb reverse tcp:5192 tcp:5192` (the same for 3191) are enough. The game page can be inspected with `chrome://inspect`. The app adds a network only if its RPC address starts with `https`.

Then link once on the live site too. MetaMask looks the address up in a list of its own and can warn players about it, whatever the code does. `https://dapp-scanning.api.cx.metamask.io/v2/scan?url=krrish41.github.io` shows the current verdict: `NONE` is good, `BLOCK` means that players see a warning. Only the owner of the site can report a wrong verdict.
