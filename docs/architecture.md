# System Architecture

The game is a static site on GitHub Pages. A backend on Render keeps pilots, runs, the leaderboard, and token withdrawals. The game works without the backend and catches up when it answers.

```text
React cockpit UI  <-->  Zustand store  <-->  Phaser scene
                            |
                       lib/session.ts          one file talks to the server
                            |
              REST (runs, upgrades, ...) + Socket.io (live feed)
                            |
                     Express backend  -->  Prisma  -->  Neon PostgreSQL
```

## Frontend (`apps/frontend/src`)

| Folder or file | Job |
| :--- | :--- |
| `App.tsx` | Chooses the screen, handles Escape, loads the game and the wallet when needed |
| `components/` | HUD, player panel, and one file per screen in `components/screens` |
| `game/scenes/MainScene.ts` | The game: spawning, collisions, difficulty, power-ups |
| `store/useStore.ts` | State shared by the game and the UI |
| `lib/session.ts` | Sign-in, retries, sending runs, upgrades, wallet link |
| `lib/runQueue.ts` | Finished runs that the server has not confirmed yet |
| `wallet/` | wagmi and viem, only downloaded when somebody uses a wallet |
| `admin/` | Admin panel at `#/admin`, also a separate download |

Rules that keep it fast:

- **Only the menu loads first.** Phaser, the wallet code, and the admin panel are separate files.
- **The scene writes to the store only when visible text changes**, and each HUD part listens to its own value.
- **Nothing blurs or repaints the running game.** Bars move with `transform`, glows fade with `opacity`.
- **Sprites are 256 px WebP files.** They are drawn at about 100 px.

All timers in a run use `MainScene.elapsedMs`, the time played. It stands still during a pause.

## Playing without the server

The free Render server sleeps when nobody plays and needs about a minute to start.

1. The game shows the profile from the last visit at once.
2. A finished run goes into the run queue in the browser, with its own id.
3. `session.ts` signs in, tries again after 5, 10, 20, 40, and then every 60 seconds, and sends the queue.
4. The server uses the run id as the key of the saved run. The same run sent twice is credited once.

Sound settings, achievements, skins, and completed missions are kept in the browser only.

## Backend (`apps/backend/src`)

| Route | Job |
| :--- | :--- |
| `GET /api/health` | Is the server up |
| `GET /api/config` | Prices and difficulty set by the admin |
| `GET /api/leaderboard?period=weekly\|allTime` | Best scores |
| `GET /api/feed` | Latest runs |
| `POST /api/auth` | Return the pilot for a saved id, or create one |
| `POST /api/user/sync` | Save a finished run |
| `POST /api/user/rename` | Change the pilot name |
| `POST /api/ship/upgrade` | Buy a shield or fuel level |
| `POST /api/wallet/bind` | Link a wallet, with a signed message |
| `POST /api/rewards/sign` | Turn credits into a signed token claim |
| `/api/admin/*` | Admin panel, behind a password |

The Socket.io event `runFinished` tells every open game about a new run.

### Trust

- **The pilot id is a password.** Whoever sends it is that pilot. Leaderboard and feed show `publicId`, a hash of it.
- **The server works out score, XP, and mission bonuses itself**, and refuses runs the game cannot produce: too fast, too much cargo, or more play time than has passed (`lib/runs.ts`).
- **It cannot see a run being played.** A forged run that stays inside those limits is accepted. Keep this in mind while credits can become tokens.
- **A wallet is linked only with a signature** from that wallet, made in the last 10 minutes.
- **Withdrawals** lock the pilot's row, sign first, and then take the credits. A claim that was never used on-chain is handed out again instead of taking credits twice.

The score and wallet-message formulas exist twice, in `packages/shared` and in the backend, because Render builds the backend folder on its own. An API test compares them.

### Data

`User` (pilot, credits, XP, high score, role, ban), `Ship` (upgrade levels), `GameSession` (one row per run), `RewardClaim` (withdrawals), `GameConfig` (one row of settings). See `apps/backend/prisma/schema.prisma`.

## Deployment

- **Frontend:** a push to `main` runs all tests, builds, and publishes to GitHub Pages (`.github/workflows/deploy.yml`). The Pages source must be set to **GitHub Actions**.
- **Backend:** Render builds from `main` with `npm run build`, which also applies changes in `schema.prisma` to the database. A change that would delete data stops the build. Make such a change by hand.
- The new frontend also works with the previous backend, so the order in which the two finish does not matter.
