# Space Cargo Runner: Release Notes

## 2 January 2027

- Three new missions every day, the same for everybody, for up to 150 credits together. Some count one run, some everything you fly that day. The start page shows them.
- The three missions from before are now the first part of a longer way with nine steps. What you have reached stays reached.
- 17 achievements instead of 4, with the progress for those you don't have yet. They count your earlier runs too.
- Missions, achievements and unlocked skins belong to your pilot now, so you see them in every browser where you are signed in.
- SCR now buy something: three paints for the ship in the hangar, for 100, 250 and 500 SCR. You see a paint on your ship before you buy it, and it shows in the run and beside your name on the leaderboard. It does not make the ship faster or stronger. The SCR you pay are destroyed.
- On a phone held sideways, the withdraw window shows the whole address of the token.
- The withdraw window shows both places side by side: credits in the game, SCR in the wallet. It says what leaves, what arrives, and that only the network fee is paid.
- An unfinished withdrawal says on which day its credits left the game, so nobody wonders why they stay the same. If more are waiting, they can be finished one after the other without closing the window.
- The low hum is gone. In its place the game plays calm music with chords and a melody, which gets a little livelier during a run.
- Nothing hisses any more. The engine starts with a rising chord, and a hit sounds like a deep, soft boom.
- The code now has the MIT license. Before, it was ISC.

## 1 January 2027

### A new start page

- The ship stands in a lit hangar. Start engine flies it through the gate and straight to its place at the bottom, where you steer it, in one movement.
- In the ship hangar, the lights of the ship take the colour of the skin you pick.
- The start page shows the record to beat, your own best and the time left in the season. While the free server wakes up, it shows the records from your last visit with their date, not an empty box.

### In a run

- The engine burns, the ship lights up what is near it, and explosions have flash, ring, sparks and smoke.
- What glows is worth collecting, what is dark is dangerous.
- A hit no longer turns the whole screen red. If your system asks for less motion, nothing shakes or flashes.
- After your best run the headline is "New record", or "First place this season" if nobody is in front of you.
- The report says what really ended the run: "out of fuel, a mine took the last of it" instead of "Catastrophic detonation".
- On slow devices, a run no longer begins in slow motion. Until now, this lasted for the first 120 pictures after loading and after every return to the window.
- On slow devices, the first hit in a run no longer stops the game for a moment.
- On screens with more than 60 Hz, a hit no longer shakes the world faster, and the ship comes up smoothly after "Play again".

### Seasons

- The leaderboard has a season, one per month. It shows how long the season still runs and who won the last one.
- An open leaderboard moves as soon as somebody finishes a better run. Before, it had to be opened again.

### Easier to read

- No text is smaller than 14 px any more, and scores, credits and amounts have at least 18 px. Every button is large enough for a thumb.
- Missions say that they count within one run, and your best progress is still there after you close the page.
- The guide explains the gauges at the top of a run, and on a phone it starts with touch. Power-ups have the same names there as in the run.
- Guests have short names such as "Guest 5646" instead of "guest_1787981655646".
- The address of the token stands in one line, in a font that tells 0 from O, with a button that copies it.

### Admin panel

- The role of a pilot is chosen with two buttons, and the checkboxes look like the rest of the page. Both also work with the keyboard.

### On the server

- The limits for the admin's password, for new pilots and for runs are counted in the database. Before, a restart of the server set them back to zero.
- A page that nobody looks at closes its live connection. It opens it again when somebody comes back, and then loads what it missed.
- `HitCount` is a new table. The Render build adds it.
- The backend runs on Vercel instead of Render (`docs/deployment.md`). After 20 quiet minutes, the first leaderboard took 2.2 to 4.8 seconds in five measurements. On Render it took 14.6 seconds, measured once after 31 quiet minutes.

## 31 December 2026

### Withdrawals

- Withdrawals are back, with a new token contract at `0x731d200CE455F3b03deb10688Bea3B018aDe19B9`. The old one was lost when SecureChain was reset to an older block in the summer, and its tokens with it.
- Every approved withdrawal that was never used is signed again for the new contract. Pressing the button is enough. With several of them, the next one is offered as soon as the last one is paid.
- After a withdrawal the game shows the address of the token. MetaMask lists the token only once it was imported with it.
- If the contract does not answer, the game says that withdrawals are not available and takes no credits. Before, it said only that something went wrong.
- The overview of the admin panel says whether withdrawals work.
- The contract is deployed with the wallet in the browser. Its private key no longer has to be written into a file.

### Fixed

- Damaged data in the browser could stop the whole page. It is now replaced by what the server has.
- An upgrade whose answer got lost could be bought twice.
- Requests without an answer waited forever. They now stop after 90 seconds.
- Two pilot names could look the same and still count as different.
- In the admin panel, "Save changes" without a change said that the credits had changed.
- Every admin page that cannot load has a "Try again" button.
- 31 kinds of strange input to the admin routes ended in a server error.
- Browsers that allow sound only after a finished touch, such as Safari on an iPhone, could stay silent for the whole visit. The sound now also comes back after a phone call.
- On an iPad, Link wallet asked for a browser extension that does not exist there. It now leads into the MetaMask app.
- Locked ships and upgrades that cost too much lit up under the mouse, as if they could be picked. In the admin panel, the chosen filter could not be read then.
- On an iPhone, the admin panel zoomed in as soon as a field was tapped.
- Holding Space to pause also pressed the button that was clicked last, so the run went on or the sound came back. Holding Escape switched between pause and play many times.
- On slow computers, a pause could end at once when other keys were pressed at the same moment, and the name box could lose its first space.
- The game connected to the wallet again at every change of the screen. An account that was switched in that moment did not count, and after a disconnect, Link wallet did not react.
- Right after the page had loaded, Disconnect wallet did nothing if the wallet was slow to answer.
- One wallet extension that hangs blocked linking and withdrawing with every other one.
- If a new release came out while somebody was playing, the page could reload in the middle of the run.
- The server closed quiet connections before Render's proxy did, so now and then a request failed for no reason.
- The admin overview counted withdrawn credits under "Tokens claimed", also those that nobody had claimed yet. The number is now called "Credits withdrawn".

### Faster

- The admin overview counts in the database instead of loading every run of the week.

### For the update

- `RewardClaim` has a new column, `contract`, and `SeasonScore` is a new table. The Render build adds both. The server fills the table when it starts.
- The address of the token contract is in the code. The variable `TOKEN_CONTRACT_ADDRESS` on the server does nothing any more.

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
