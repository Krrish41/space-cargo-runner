# Space Cargo Runner

**Space Cargo Runner** is a retro-futuristic arcade runner built with React, Phaser, Zustand, Socket.io, Express, Prisma, and PostgreSQL. Jump in as a guest pilot, dodge hazards, collect cargo, trigger power-ups, upgrade your ship, and chase the leaderboard.

**Play it live:** [https://krrish41.github.io/space-cargo-runner/](https://krrish41.github.io/space-cargo-runner/)

> **Note:** This repository is a standalone, smaller version of Space Cargo Runner. The backend work I did on the game during my EtherAuthority internship (database schema, leaderboard and anti-cheat services) was built in the company's environment and is not included here.

---

How to play, with all hazards and power-ups: [docs/game-guide.md](docs/game-guide.md).

## Features

- **High-Octane Gameplay**: Fast lateral ship controls with keyboard, pointer, or touch input. Dodge asteroids, mines, and space debris.
- **Upgrades & Economy**: Collect cargo and data caches. Upgrade your hull and fuel tank in the Shop.
- **Power-Ups**: Trigger Shields, Magnets, Double Score multipliers, and Slow-Motion temporal shifts.
- **Progression**: Earn achievements, complete missions, and unlock unique ship skins in the Hangar.
- **Competitive Edge**: Real-time Leaderboard and live comms feed (when the backend is connected).
- **Admin Mission Control**: An integrated admin panel to manage users, ban bad actors, monitor game sessions, approve large withdrawals, and tune game economy variables live.
- **Fair Play**: The server plays every run again from the recorded steering, so made-up scores do not count.
- **Offline**: After the first visit the game also starts without a connection.

---

## Architecture & Monorepo Layout

This project uses a monorepo structure containing both the frontend client and the backend server.

```
apps/frontend      React + Vite UI, Phaser game scene, Zustand store, Admin Panel
apps/backend       Express + Socket.io API, Prisma persistence, PostgreSQL
packages/shared    Rules of a run, score formula, and shared TypeScript types
packages/contracts Reward token contract (Hardhat)
e2e                Browser tests (Playwright)
docs               Game guide, architecture, testing, deployment, game design, and a writeup
.github/workflows  Tests and GitHub Pages deployment
```

---

## Local Development & Setup

### Prerequisites

- Node.js 22 or newer
- PostgreSQL, only if you run the backend

### Frontend only

The game is playable without a backend, so this is the quickest start:

```bash
npm install
npm run dev:frontend
```

Open `http://localhost:5190/space-cargo-runner/`.

### With the backend

1. Copy `apps/backend/.env.example` to `apps/backend/.env` and set `DATABASE_URL` to your PostgreSQL database.
2. Create the tables:
   ```bash
   cd apps/backend
   npx prisma db push
   ```
3. Back in the root folder, start the server on `http://localhost:3001`:
   ```bash
   npm run dev:backend
   ```

On `localhost` the frontend uses that address by itself. For another address, set `VITE_BACKEND_URL` in `apps/frontend/.env`.

### Tests

```bash
npm test
```

This needs Docker and an installed Edge or Chrome. See [docs/testing.md](docs/testing.md) for the single test suites and the ports they use.

---

## Admin Panel

The admin panel is at `#/admin`, for example `http://localhost:5190/space-cargo-runner/#/admin`.

Set `ADMIN_PASSWORD` and `ADMIN_TOKEN_SECRET` in the environment of the backend, then log in with that password. Without them the panel stays closed.

---

## Build and Deployment

### Frontend (GitHub Pages)

The frontend is a static Vite build, configured to deploy seamlessly to GitHub Pages.

To build the frontend manually:
```bash
npm run build --workspace frontend
```
To preview the production build:
```bash
npm run preview:frontend
```

**GitHub Actions**: A CI/CD workflow is included in `.github/workflows/`. On every push to the `main` branch it runs all tests, builds the frontend, and deploys the `apps/frontend/dist` folder to GitHub Pages. A failing test stops the deploy.

The backend, its variables, and the token contract are described in [docs/deployment.md](docs/deployment.md).

### Playability without a Backend

The hosted server sleeps when nobody plays and needs about a minute to wake up. You do not have to wait for it: start a run at once. Finished runs are kept in your browser and sent when the server answers. That works for 10 runs in a row; after that you fly practice runs without credits. Until then, the leaderboard shows that it cannot be loaded.

---

## Web3 Notes (Optional)

Wallet connection is optional and primarily used for withdrawing in-game credits as tokens on the SecureChain network. Guest mode is the default path and is enough to play immediately. Linking a wallet asks for a signature, which is free and sends no transaction. The first withdrawals of new pilots and large ones are checked by the admin before they are paid out.

**SecureChain Network Details:**
```
Network Name: SecureChain Mainnet
RPC URL: https://mainnet-rpc.scai.network
Chain ID: 34
Currency Symbol: SCAI
Block Explorer: https://explorer.securechain.ai
```

---

## License

[ISC](LICENSE)
