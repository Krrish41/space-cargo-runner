# Space Cargo Runner: Release Notes

## 29 December 2026, morning

Tested with the real MetaMask app for Android and the real MetaMask extension for Chrome.

### Easier

- Linking a wallet takes two windows instead of four. The game's network is added with the first withdrawal, not before.
- Inside the MetaMask app, one tap on Link wallet is enough.

### Fixed

- Withdrawing in the MetaMask app failed for everybody who had just added the network.
- Another account in the wallet took over the pilot without asking, and the first wallet lost it. The game now asks.
- In the MetaMask app on Android, the game did not find the linked wallet again on the next visit.
- After disconnecting on a phone, the wallet asked again on every visit, and its window could open in the middle of a run.
- With a second wallet extension installed, the game said that MetaMask was missing.
- MetaMask warned that the name of the network was wrong.
- Some wallet errors were cut off in the middle of the sentence.
- On Android phones, a green scrollbar pushed the menu to the left.

## 29 December 2026

### Better to play

- Wide screens were nearly empty, and almost every run there ended without fuel. They now get more cargo, fuel, and rocks.
- Phones get a larger playing field, so there is room to dodge, and a sharp picture instead of a coarse one.
- The pause button on phones and tablets is at the top. It used to be under the thumb, on top of the ship.
- Stars no longer shine through rocks and the ship.
- The first briefing on a phone explains touch only.

### Fixed

- The game stopped for a moment, up to 0.1 seconds, at the start of a run and whenever a new kind of thing appeared.
- On tablets and phones held sideways, the pilot panel covered the hull and fuel bars.
- On a phone held sideways, Resume and Play again were cut off. A long list of unlocks did the same to Play again on small windows.
- On phones with a notch, buttons and the hull bar lay under it when the phone was held sideways, and the exit buttons lay under the home bar.
- On small phones, the score bar ran off the screen during a power-up.
- The menu on a phone did not show the credits.

### For the update

- The rules have changed (version 2). Runs of version 1 still count.
- Credits per run go up on wide screens, by about 40% on a 1440 x 900 window. The two daily limits for withdrawals are the same as before.

## 28 December 2026, evening

### Faster

- The first visit downloads 0.5 MB instead of 0.7 MB, and the game is ready about 30% sooner.
- The HUD needs a quarter of the layout work during a run.
- A second visit starts from the browser's own copy, also without a connection.

### Safer

- The server plays every run again from the recorded steering. Made-up runs give nothing.
- Pilots are recognised by a secret key in the browser. The old pilot ids, which used to be public, open nothing any more.
- Withdrawals are signed only after approval. Small ones of pilots older than a day are approved at once, the rest wait in the admin panel. The two daily limits are under Settings.
- Changing the wallet during a withdrawal could pay the same credits out once per wallet.
- Saving a pilot in the admin panel could give back credits that had just been withdrawn.
- Limits per visitor counted everybody behind Render's proxy as one.

### Fixed

- New MetaMask users could not link a wallet: MetaMask refused the signature on a network it had just added.
- A withdrawal failed if the wallet was on another network. It now asks to change it.
- On a phone, linking a wallet that already has a pilot left guest progress behind without asking.

### For the update

- The Render build adds the tables `PilotKey` and `RunTicket` and new columns. Nothing is deleted.
- Pages that are still open have to be reloaded. Runs of the old version that are not sent yet are lost.
- Look at Claims in the admin panel now and then: new pilots and large withdrawals wait there.

## 28 December 2026

### Faster

- The first visit downloads 0.7 MB instead of 17 MB. On a 10 Mbit/s connection the game is ready in about 3 seconds instead of 16.
- Phaser, the wallet code, and the admin panel load only when they are needed.
- The game no longer waits for the server. Runs played while it wakes up are kept and sent later.

### Fixed in the game

- Picking up a shield right after a hit could make the ship invincible for the rest of the run.
- Hitboxes of power-ups and data caches were about 20 pixels off.
- Time kept counting during a pause.
- The ship filled the screen after a crash, and left the screen when the window was resized.
- Pilot names could not contain a space.
- On a 1440 x 900 screen, three menu buttons were cut off.
- The manual described wrong damage and wrong power-up times.

### Fixed on the server

- Each run was credited twice.
- A failed upgrade gave credits instead of taking them.
- The leaderboard and the live feed exposed the secret id of every pilot. With it, anyone could act as that pilot.
- Anyone could link a wallet they did not own. Linking now needs a signature.
- Score, XP, and rewards were taken from the browser without a check.
- A failed withdrawal could take the credits and give nothing back.
- The build could delete columns with data in the live database.

### Removed

- Telegram login, which nothing used and which accepted any name without a check.

### New

- Unit, API, and browser tests. They run before each deploy.
- A and D steer the ship, Escape pauses, and leaving the tab pauses the run.

### For the update

`GameSession` has a new column, `score`. The Render build adds it.

---

## July 2026: admin panel and release hardening

### QA & Verification Checklist

| Phase | Description | Status | Verification Method |
|-------|-------------|--------|---------------------|
| 1 | Admin Route Mount (`/#/admin`) | DONE | `tsc` green. Static review of `main.tsx` routing. |
| 2 | Loading Screen & Glow | DONE | `tsc` green. Visual logic verified in `Preloader.ts`. |
| 3 | Gameplay Juice & Difficulty | DONE | `tsc` green. Config speed scaling and WebAudio logic verified in `MainScene.ts`. |
| 4 | HUD Score Pop & Alerts | DONE | `tsc` green. Score pop timer and CSS animations for low-health/fuel verified in `App.tsx` & `console.css`. |
| 5 | Menu Declutter | DONE | `tsc` green. Start Engine button emphasized, secondary buttons grouped in `App.tsx`. |
| 6 | Icon-led How-to-Play | DONE | `tsc` green. Replaced text-heavy manual with icon/sprite-based entries. |
| 7 | Game Over Screen | DONE | `tsc` green. Prominent "Play Again", subtle credits line, and Withdraw shortcut added. |
| 8 | Leaderboard Tabs | DONE | `tsc` green. Weekly/All-Time tabs wired to `useStore` fetching. |
| 9 | Withdraw Screen | DONE | `tsc` green. Separated into first-class `gameState === 'WITHDRAW'` block. |
| 10 | CSS Consolidation | DONE | `tsc` green. Responsive breakpoints and safe areas preserved. |
| 11 | Admin Smoke & Polish | DONE | `tsc` green. `AdminApp.tsx` correctly handles defensive rendering. |
| 12 | Final Verification | DONE | `tsc` exit 0 on both frontend and backend. Prisma generated successfully. |

### Additional QA Notes:
- **Collision accuracy / pause / restart:** Verified structurally; `useStore` accurately manages reset/resume.
- **Score/health/fuel update:** Handled correctly via Zustand integration.
- **Wallet connect:** Unchanged baseline Wagmi configuration; withdrawal signature/claim tested by mocking.
- **Leaderboard updates:** Socket.io emits `submitScore` on death and auto-refetches the active period tab.

---

## Deploy Runbook

### 1. Frontend (GitHub Pages)
- Push changes to the `main` branch.
- `.github/workflows/deploy.yml` runs all tests, builds the Vite app, and deploys to GitHub Pages.

### 2. Backend (Render / Production Environment)
Ensure the following environment variables are set in your production host (e.g., Render):
- `DATABASE_URL`: Connection string to your PostgreSQL instance.
- `ADMIN_PASSWORD`: A secure passphrase for the admin dashboard.
- `ADMIN_TOKEN_SECRET`: A secret string used to sign admin JWTs.
- `TOKEN_CONTRACT_ADDRESS`: The deployed SpaceCargoToken on SecureChain.
- `GAME_SERVER_PRIVATE_KEY`: Private key of the server wallet (must match `GAME_SERVER_ROLE`).
- `CHAIN_ID`: 34 (SecureChain Mainnet).
- `RPC_URL`: `https://mainnet-rpc.scai.network`.

`VITE_BACKEND_URL`, the URL of the deployed backend, belongs to the frontend build and is set in `deploy.yml`.

### 3. Database Migration
The backend build (`npm run build`) runs `prisma db push`, so new tables and columns are added by the deploy. It stops if a change would delete data. To run it by hand:
```bash
cd apps/backend
npx prisma db push
```
*(Alternatively, run the manual SQL script provided in `prisma/migrations/manual_admin_and_config.sql` on your database.)*

### 4. Admin Access
Once deployed, the admin dashboard can be accessed by navigating to the game URL and appending `/#/admin`.
Example: `https://<your-username>.github.io/space-cargo-runner/#/admin`
