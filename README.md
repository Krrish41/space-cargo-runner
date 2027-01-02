# Space Cargo Runner

A space arcade game for the browser. You steer a cargo ship through asteroids, mines and debris, collect cargo, upgrade the ship and compete for the month's best score. The server flies every run again from the recorded steering, so a score cannot be typed in.

**Play it:** [krrish41.github.io/space-cargo-runner](https://krrish41.github.io/space-cargo-runner/). It needs no account and runs on phones and computers.

![The start page: the ship in its hangar, with the record to beat and the button that starts the engine](docs/images/start.jpg)

*Taken from a local copy. The pilots and their scores are samples.*

> This is a standalone, smaller version. The backend I worked on during my EtherAuthority internship was built in the company's environment and is not included here.

## In the game

- Steering by keyboard, mouse or touch, on any screen from a small phone to a wide monitor
- Four power-ups: shield, magnet, slow motion and double score
- Three missions a day, a longer way of nine steps, 17 achievements, ship upgrades and skins
- A leaderboard with monthly seasons that moves while you look at it, and a live feed of finished runs
- Playable without the server: finished runs wait in the browser and are sent later
- Optional: link a wallet and withdraw credits as SCR on SecureChain. SCR is the game's own token and not a way to earn money: its contract creates it for withdrawals and has no function to buy it or to exchange it for anything. Three paints for the ship can be paid with it; the SCR are destroyed
- An admin panel for pilots, runs, withdrawals and game settings

[How to play](docs/game-guide.md) describes every hazard and power-up.

## Measured

- <!-- replay -->Of 12,000 honest runs, flown by a test pilot in 3 browsers, the server refused 0 and gave 0 another score. Of 84,000 runs that were changed afterwards it refused 79,659. Only 421 got a higher score, each with steering that really leads there.<!-- /replay -->
- <!-- live -->With 500 players connected, all of them have a new score 39 ms after the run was sent (on one computer, so without the way through the internet).<!-- /live -->
- <!-- leaderboard -->With 1,000,000 runs of 50,000 pilots in the database, reading the season board takes 3.5 ms. Working it out from the runs each time takes 151 ms.<!-- /leaderboard -->

[docs/measurements.md](docs/measurements.md) says how, on which computer and when. The scripts write these lines themselves.

## How it is built

```text
apps/frontend       React, Phaser and Zustand, built with Vite
apps/backend        Express, Socket.io and Prisma on PostgreSQL
packages/shared     Rules of a run, used by the game and the tests
packages/contracts  Token contract (Hardhat, OpenZeppelin)
e2e                 Browser tests (Playwright)
scripts/measure     The measurements above
```

A run is calculated in fixed steps from a seed, so the same steering gives the same run in every browser and on the server. [docs/architecture.md](docs/architecture.md) explains this, the season board, and what the server trusts.

## Run it

You need Node.js 22 or newer. The game alone starts without a backend:

```bash
npm install
npm run dev:frontend
```

Open `http://localhost:5190/space-cargo-runner/`.

For the backend you also need PostgreSQL. Copy `apps/backend/.env.example` to `apps/backend/.env`, set `DATABASE_URL`, then:

```bash
npm --workspace backend exec -- prisma db push
npm run dev:backend
```

`npm test` runs the unit, API and browser tests. It needs Docker, and Edge or Chrome. [docs/testing.md](docs/testing.md) lists every suite, [docs/deployment.md](docs/deployment.md) how the parts are published.

## Limits

- The free server sleeps when nobody visits. After 20 quiet minutes, its first leaderboard took 2.2 to 4.8 seconds (five measurements over the internet on 1 January 2027). Until then you see the records from your last visit. After 10 runs without contact you fly practice runs that give no credits.
- A program that steers well can still earn credits, but only as fast as time passes. Daily limits and a check by the admin keep the damage small.
- Settings and the chosen skin stay in one browser.
- The wallet part was tried with MetaMask for Chrome and for Android, not on an iPhone.

## License

[MIT](LICENSE)
