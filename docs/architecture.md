# System Architecture

The game is a static site on GitHub Pages. A backend on Vercel keeps pilots, runs, the leaderboard, and token withdrawals. The game works without the backend and catches up when it answers.

```text
React screens     <-->  Zustand store  <-->  Phaser scene
                            |
                       lib/session.ts          one file talks to the server
                            |
              REST (runs, upgrades, ...) + Socket.io (live feed, live board)
                            |
                     Express backend  -->  Prisma  -->  Neon PostgreSQL
```

## Frontend (`apps/frontend/src`)

| Folder or file | Job |
| :--- | :--- |
| `App.tsx` | Chooses the screen, handles Escape, loads the game and the wallet when needed |
| `dock/` | The hangar behind the start page, and the launch out of it |
| `components/` | HUD, player panel, and one file per screen in `components/screens` |
| `packages/shared/src/sim.ts` | The rules of a run: movement, spawning, collisions, fuel, power-ups |
| `packages/shared/src/missions.ts` | The missions of a day, the long way, and when one is reached |
| `game/scenes/MainScene.ts` | Plays `sim.ts`, draws it, and records the steering |
| `store/useStore.ts` | State shared by the game and the UI |
| `lib/launch.ts` | Where the ship of the run is, so that the ship from the hangar flies there |
| `lib/session.ts` | Sign-in, retries, sending runs, upgrades, wallet link |
| `lib/runQueue.ts` | Finished runs that the server has not confirmed yet |
| `lib/savedBoards.ts` | The last leaderboards, shown until the server answers |
| `lib/pilotKey.ts`, `lib/tickets.ts` | The secret key of this browser, and the tickets for the next runs |
| `sw.js` | Offline cache |
| `lib/progress.ts`, `lib/achievements.ts` | What the pilot has done so far, and the achievements that a run can reach |
| `lib/paints.ts`, `game/paintJob.ts` | How the paints look, in the hangar and in the run |
| `lib/payments.ts` | Payments for paints that the server has not confirmed yet |
| `wallet/` | wagmi and viem, only downloaded when somebody uses a wallet |
| `admin/` | Admin panel at `#/admin`, also a separate download |

Rules that keep it fast:

- **Only the menu loads first.** Phaser, the hangar, the records, the wallet code, and the admin panel are separate files.
- **Builds contain only the parts of Phaser the game uses** (`apps/frontend/phaser-lite.js`). The dev server uses all of Phaser, so a missing part shows up in the browser tests, not in development.
- **The scene writes to the store at most 10 times a second**, and each HUD part listens to its own value.
- **Sprites and floating texts are reused** instead of created again.
- **Nothing blurs or repaints the running game.** Bars move with `transform`, glows fade with `opacity`.
- **Everything that moves is on one texture.** `Preloader.ts` puts the 256 px WebP files from `src/assets` and the simple shapes on it. It has room for 12 pictures, and all 12 are used; a 13th needs a larger `CELL` grid. Only the sky behind them is a second one. With several textures, Phaser builds another graphics program for every number of them it meets, and each one stopped the game for 30 to 80 ms.
- **What a run needs is prepared before it starts:** the graphics program of the hit flash while loading, and the sound device on the first tap.
- **A service worker keeps the game files.** A second visit starts from the cache, also without a connection. Wallet and admin code are not cached. The page itself always comes from the network if there is one, so a release is visible on the next visit.

## The hangar

The start page and the ship hangar stand in front of one scene. `dock/` draws it with WebGL, without a library: two pictures (the hangar and the ship), and a shader that adds what moves, which is lamps, wet floor, engine and the neon name.

- **The page says where things belong.** An element with `data-dock="ship"` or `data-dock="title"` keeps the place free, and the scene draws the ship or the name there. The heading stays in the page as text, for screen readers.
- **Below it lie the same pictures as plain images.** They are visible until the scene is ready, and stay if the browser has no WebGL or no graphics chip, or if the scene is too slow even at a third of its resolution.
- **The launch is only a picture.** The run starts at once behind it. The camera flies through the gate, and the ship goes straight to its place at the bottom of the run. `MainScene` says in `lib/launch.ts` where that place is, also while the player steers already, and shows its own ship as soon as the hangar's ship is there. Then the scene stops drawing. Without the drawn hangar, the ship comes up from below.
- **With reduced motion** it is drawn once and stands still, and a run starts without the flight.

## A run

`sim.ts` calculates a run in steps of 1/60 second. It uses no clock and no `Math.random`: the same seed, field size, ship, and steering always give the same run. The scene draws between two steps, so the picture is smooth at any frame rate. Phaser's own smoothing of the frame times is off (`smoothStep` in `PhaserGame.tsx`), because it slows the game down on devices that draw fewer than 60 pictures a second.

`fieldFor` gives every window a playing field between 480 x 640 and 1600 x 1200, with the shape of the window, and the camera scales it. So a phone has room to dodge, and a large monitor is not empty. Wider fields get more things: a simple test pilot earns about 700 credits per run on every screen from a tablet up, and about 420 on an upright phone.

The field is fixed when a run starts. If the window changes during the run, the camera zooms. On phones the canvas has up to two pixels per window pixel, so the picture is sharp.

`RULES_VERSION` in `sim.ts` goes up with every change of the rules. The server also accepts the versions back to `OLDEST_RULES`, and a run follows the rules that came with its ticket. So no run is lost while an update is rolled out, whichever side is updated first.

## Playing without the server

The free server and its database sleep when nobody plays, and a server can always be unreachable. So nobody waits for it:

1. The game shows the profile from the last visit at once.
2. Each run uses up a ticket: an id and a random seed from the server. The browser keeps 10 of them. With no ticket left, the run is a practice run and gives no credits. Somebody who has never reached the server needs no ticket, because the server accepts such runs in a pilot's first 10 minutes.
3. A finished run goes into the run queue in the browser.
4. `session.ts` signs in, tries again after 5, 10, 20, 40, and then every 60 seconds, and sends the queue.
5. The server uses the run id as the key of the saved run. The same run sent twice is credited once.
6. The leaderboards from the last visit stay on the screen with their date, until fresh ones arrive. A first visit gets the all-time records that were saved when the site was built ([deployment.md](deployment.md)). A saved season is not shown once its month is over.

Sound settings and the chosen skin are kept in the browser only.

## Backend (`apps/backend/src`)

| Route | Job |
| :--- | :--- |
| `GET /api/health` | Is the server up, and with which commit |
| `GET /api/config` | Prices and difficulty set by the admin |
| `GET /api/leaderboard?period=season\|weekly\|allTime` | Best scores. For the season also its time left and the last winner |
| `GET /api/feed` | Latest runs |
| `POST /api/auth` | Return the pilot of this browser's key, or create one. Also returns tickets and the progress |
| `POST /api/tickets` | More tickets |
| `POST /api/user/sync` | Play a finished run again and save the result |
| `GET /api/records` | What only the achievements need: the best place at the end of a season, and finished withdrawals |
| `POST /api/user/rename` | Change the pilot name |
| `POST /api/ship/upgrade` | Buy a shield or fuel level |
| `POST /api/wallet/bind` | Link a wallet, with a signed message |
| `POST /api/rewards/sign` | Turn credits into a signed token claim, or into one that waits for the admin |
| `GET /api/rewards/open` | The withdrawal that is not finished yet, and how many wait behind it |
| `POST /api/paints/pay` | Check the payment for a paint on the chain, and give the paint |
| `POST /api/paints/find` | Look for payments of the linked wallet that were never reported |
| `POST /api/paints/wear` | Put a paint on, or take it off |
| `/api/admin/*` | Admin panel, behind a password |

An upgrade request says which level it starts from. If the ship is already past it, only the answer got lost, and nothing is bought again.

The Socket.io event `runFinished` tells every open game about a new run.

### Seasons

A season is one month in UTC. `SeasonScore` holds the best run of each pilot and month, and its index `(seasonId, score DESC, updatedAt)` is in the order of the board, so the ten best are read without looking at the rest. Whoever reached a score first stays in front.

- **A run is entered in the same transaction that saves it.** A better one replaces it, a worse one changes nothing.
- **Nothing runs when a month ends.** The next run gets the next number, so the server may sleep through the change.
- **An ordinary server process fills in what is missing** for this month and the last one when it starts (`src/index.ts`). That brought in the runs from before seasons existed. On Vercel nothing does this, and nothing has to, because every run since then is entered when it is saved.
- **If the admin deletes a run,** the best of that pilot's other runs in the month takes its place. A banned pilot is not shown.

An open leaderboard moves by itself: `runFinished` names the pilot, the score and the season, and the page puts the run in its place (`lib/board.ts`) without asking the server. It loads the board again after a lost connection and when a run belongs to a new season.

An event reaches only the pages that are connected to the same instance of the server. There can be several, and then a page sees the other runs the next time it loads the board. Redis could pass the events on, but so far nothing needs it, and the index does what a sorted set in Redis would do.

**A page is connected only while somebody is looking at it** (`lib/liveRuns.ts`): not in a hidden tab, and not after ten minutes without a touch or a key. Otherwise a forgotten tab would keep the server busy. After every new connection the page asks for what it missed.

### Missions and achievements

Every day has three missions, the same for everybody. `missions.ts` chooses them by the number of the day in UTC, so nothing has to run at midnight, and the same three come back only after 60 days. Beside them is a longer way of nine steps, each paid once.

- **Nothing notes that a mission was paid.** In the transaction that saves a run, the server adds up the runs that are already saved (`lib/progress.ts`). A mission that was not reached before this run and is reached with it is paid with this run. Runs of one pilot are saved one after the other, so two at the same moment cannot both be paid.
- **One query reads the whole progress,** once per sign-in and once per saved run, with the index on `userId`.
- **The browser counts the same way,** with the same file, and adds the runs that the server does not have yet. The answer also names the time of the server, so a wrong clock shows the right day.
- **The achievements are worked out from the same numbers,** plus upgrades, paints, finished withdrawals and the best place at the end of a season. So earlier runs count, and every browser of the pilot shows the same. What an older version had noted in a browser stays reached there.

### Trust

- **The browser's key is the password.** Each browser makes a random key and sends it with every request. The server stores only its hash (`PilotKey`). A pilot has one key per browser that signed in with the pilot's wallet.
- **The pilot id opens nothing.** It used to, and it was public for a while. A pilot from that time can be taken over with it once, if there is no wallet. All withdrawals of such a pilot wait for the admin.
- **The server believes only the steering.** It plays the run again with `sim.ts` and saves what comes out. This takes about 1 ms per minute of play.
- **Nobody plays faster than time passes.** Every second adds one second of air time to a pilot, up to an hour. Each run uses up its length, also a refused one. A new pilot starts with one minute.
- **Guessing is slow.** Attempts at the admin's password, new pilots per address and played-back runs per pilot are counted in the database (`HitCount`), so the limits hold for every instance of the server and after a restart. The table stores a hash, not the address. The wider limits on all other requests are counted in memory.
- **A program that plays well is still possible.** It earns credits in real time, like a player. The payout limits below keep the damage small.
- **A wallet is linked only with a signature** from that wallet, made in the last 10 minutes.

### Wallet windows

The game asks the wallet for as little as possible, and only after a tap. MetaMask forbids sites to ask on their own.

- **Linking** asks for the account and one signature, on whatever network the wallet uses. In the browser of a wallet app, one tap on Link wallet is enough.
- **The first withdrawal** adds the game's network. MetaMask then refuses the payment until the site has asked for the account again, so `withAccess` in `wallet/access.ts` does that.
- **Another account in the wallet** never takes over the pilot by itself. The game asks which one to keep.
- **During a run** the game asks nothing.

The rules of a run, the missions, the score and wallet-message formulas, and the address of the token contract exist twice, once for the game and once in the backend, because the backend folder is built on its own. An API test compares them.

### Withdrawals

The contract accepts a signature for as long as it is unused, and nobody can take it back. So the server signs only what is approved:

1. The credits are taken, and the claim is saved with its amount of tokens.
2. It is approved at once if the pilot is at least a day old and both daily limits have room: `instantPayoutPilot` (1000 credits) and `instantPayoutTotal` (10,000 credits for all pilots). Otherwise it is `pending` until the admin approves or rejects it. Both limits can be changed in the admin panel; 0 sends everything to the admin.
3. An approved claim is signed when the player asks for it. From then on it cannot be rejected.
4. A pilot has one open claim. Until its signature is used on-chain, the same claim is signed again and no more credits are taken.

Each signature is stored with the contract it is for. If the contract is deployed again, older signatures count as nothing, and their claims are signed again. The answer names the contract too, and the game sends nothing if it knows another one. If there is no contract at the address, or the node does not answer, the player reads that and keeps the credits.

An open claim belongs to one wallet. The pilot cannot link another one before it is finished, because each wallet could use its own signature for the same credits.

### Paints for SCR

Three paints for the ship cost SCR instead of credits. They change only how the ship looks: `sim.ts` does not know them.

A purchase is one ordinary token transfer from the linked wallet to `0x…dEaD`, an address nobody has the key to. So the SCR are gone for everybody, and no new contract is needed.

- **The server believes only the chain.** It asks the node for the receipt: the transaction succeeded, it is our contract, the sender is the wallet linked to this pilot, the receiver is the address above, and the amount is the price of a paint.
- **The amount says which paint was bought.** So a price never changes, and a new paint needs a price of its own.
- **Each transaction counts once.** Its hash is the key of `PaintPayment`.
- **A payment is not lost.** The browser notes the transaction before it waits for the network and sends it again after every sign-in. If the browser forgot it, the server asks the block explorer for transfers of this wallet when the hangar opens, and checks each one on the node as above. Without the explorer, only this search is missing.
- **While a payment is on its way,** the hangar says so and offers no second purchase.

### Data

`User` (pilot, credits, XP, high score, role, ban), `PilotKey` (browsers of a pilot), `RunTicket` (runs that may still be flown), `Ship` (upgrade levels), `GameSession` (one row per run), `SeasonScore` (best run per pilot and month), `RewardClaim` (withdrawals), `PaintPayment` (SCR paid for paints), `HitCount` (attempts for the limits above), `GameConfig` (one row of settings). See `apps/backend/prisma/schema.prisma`.

How all of this is published: [deployment.md](deployment.md).
