# Deployment

| Part | Runs on | Published by |
| :--- | :--- | :--- |
| Game (`apps/frontend`) | GitHub Pages | Every push to `main`, after all tests have passed (`.github/workflows/deploy.yml`) |
| Backend (`apps/backend`) | Render | Every push to `main` |
| Database | Neon PostgreSQL | The backend build applies changes in `schema.prisma` |
| Token contract (`packages/contracts`) | SecureChain, chain 34 | By hand, see below |

The game is usually published a few minutes before the backend. Runs from that time still count.

## Game

The Pages source in the repository settings must be **GitHub Actions**. `VITE_BACKEND_URL`, the address of the backend, is set in `deploy.yml`. The address of the token contract is in `apps/frontend/src/contracts/SpaceCargoToken.ts`.

## Backend

| Variable | Value |
| :--- | :--- |
| `DATABASE_URL` | Connection string of the PostgreSQL database |
| `ADMIN_PASSWORD` | Password of the admin panel. Without it and the next one, the panel stays closed |
| `ADMIN_TOKEN_SECRET` | A long random text that signs the admin's login |
| `TOKEN_CONTRACT_ADDRESS` | The token contract |
| `GAME_SERVER_PRIVATE_KEY` | Key that signs the withdrawals. Its address must have `GAME_SERVER_ROLE` in the contract |
| `CHAIN_ID` | 34 |
| `RPC_URL` | `https://mainnet-rpc.scai.network` |

`npm run build` runs `prisma db push`, so new tables and columns are added by the deploy. A change that would delete data stops the build; make such a change by hand.

When the backend starts, its log says in one line whether withdrawals work, for which contract, and which address signs them.

The admin panel is at `#/admin`, for example `https://krrish41.github.io/space-cargo-runner/#/admin`. New pilots and large withdrawals wait there under Claims.

## Token contract

Deploy it again if it is gone. That happened in the summer of 2026, when SecureChain was reset to an older block. Players then read that withdrawals are not available, and no credits are taken.

A deployment is a real transaction and cannot be undone. It costs about 0.0015 SCAI.

1. Find the address that signs the withdrawals in the log of the backend (`The signer is 0x...`).
2. Copy `packages/contracts/.env.example` to `packages/contracts/.env`. Fill in that address, and the key of the wallet that pays and becomes the admin of the contract.
3. Run `npm run test:contracts`, then `npm --workspace contracts run deploy:mainnet`. It prints the address of the new contract, then `Deployed. The contract accepts the game server.`
4. If it is the same address as before, run the deployment once more and use the second address. Otherwise old signatures would work again.
5. Put the new address into `apps/frontend/src/contracts/SpaceCargoToken.ts`, push it, and set `TOKEN_CONTRACT_ADDRESS` in the backend right after that.
6. The log of the backend must now say `Withdrawals are on`. Then make one small withdrawal in the game.

Withdrawals that were approved but never used are signed again for the new contract. The players take no other step than pressing the button.

If the game and the backend use different contracts for a moment, the game asks the player to reload the page and sends nothing.
