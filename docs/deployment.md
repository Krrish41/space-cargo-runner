# Deployment

| Part | Runs on | Published by |
| :--- | :--- | :--- |
| Game (`apps/frontend`) | GitHub Pages | Every push to `main`, after all tests have passed (`.github/workflows/deploy.yml`) |
| Backend (`apps/backend`) | Vercel | Every push to `main` |
| Database | Neon PostgreSQL | The backend build applies changes in `schema.prisma` |
| Token contract (`packages/contracts`) | SecureChain, chain 34 | By hand, see below |

The backend is usually ready a few minutes before the game, because the game waits for all tests. Runs from that time still count.

## Game

The Pages source in the repository settings must be **GitHub Actions**. `VITE_BACKEND_URL`, the address of the backend, is set in `deploy.yml`. The address of the token contract is in `apps/frontend/src/contracts/SpaceCargoToken.ts`, and the same address is in `apps/backend/src/lib/chain.ts`.

Before the build, `scripts/save-records.mjs` asks the backend for the ten best flights and puts them into the page, so that a first visitor sees records while the free server wakes up. If the backend does not answer, the page is published without them.

## Backend

`api/index.ts` hands the whole server to Vercel as one function, and `vercel.json` sends every request to it. The function runs in Washington, D.C. (`iad1`), next to the database in AWS US East 1. The project has the root directory `apps/backend` and these variables:

| Variable | Value |
| :--- | :--- |
| `DATABASE_URL` | The **pooled** connection string of Neon, because every instance opens connections of its own |
| `DIRECT_URL` | The connection string **without** the pool. Only the build uses it, for `prisma db push` |
| `ADMIN_PASSWORD` | Password of the admin panel. Without it and the next one, the panel stays closed |
| `ADMIN_TOKEN_SECRET` | A long random text that signs the admin's login |
| `GAME_SERVER_PRIVATE_KEY` | Key that signs the withdrawals. Its address must have `GAME_SERVER_ROLE` in the contract. Use a new key that holds no money, never the one of your own wallet |
| `CHAIN_ID` | 34 |
| `RPC_URL` | `https://mainnet-rpc.scai.network` |
| `EXPLORER_URL` | Optional. `https://explorer.securechain.ai`, where the server looks for forgotten payments |

The build runs `prisma db push`, so new tables and columns are added by the deploy. A change that would delete data stops the build; make such a change by hand. That also holds for the way back to a commit without a table that now has rows: drop the table first, or the old version is not built. `https://space-cargo-api.vercel.app/api/health` names the commit that is running.

A function runs for at most 300 seconds, and with it every live connection. The page then connects again by itself.

### The backend as an ordinary server

Until January 2027 the backend ran on Render, and it still can, there or on any other host with Node.js. Root directory `apps/backend`, build command `npm run build`, start command `npm start`. It needs the variables above without `DIRECT_URL`, and `DATABASE_URL` may be the address without the pool.

### Admin panel

The admin panel is at `#/admin`, for example `https://krrish41.github.io/space-cargo-runner/#/admin`. New pilots and large withdrawals wait there under Claims. Its overview says whether withdrawals work, for which contract, and which address signs them.

## Token contract

Deploy it again if it is gone. That happened in the summer of 2026, when SecureChain was reset to an older block. Players then read that withdrawals are not available, and no credits are taken.

A deployment is a real transaction and cannot be undone. It costs about 0.0015 SCAI. The wallet in your browser, for example MetaMask, pays for it and becomes the admin of the contract. Its private key stays in the wallet.

1. Copy the address that signs the withdrawals from the overview of the admin panel (`The signer is 0x...`).
2. Copy `packages/contracts/.env.example` to `packages/contracts/.env` and fill in that address.
3. Run `npm run test:contracts`, then `npm --workspace contracts run deploy:mainnet`. It opens a page at `http://127.0.0.1:5191`. Press the button there and confirm in the wallet.
4. The script checks the new contract and writes its address into the game and the backend. Run all tests, commit, and push.
5. The overview must now say `Withdrawals are on`. Then make one small withdrawal in the game.

Withdrawals that were approved but never used are signed again for the new contract. The players take no other step than pressing the button.

If the game and the backend use different contracts for a moment, the game asks the player to reload the page and sends nothing.
