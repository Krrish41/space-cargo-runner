# Game Design Document

## Concept

Space Cargo Runner is an endless space-courier survival game. The player pilots a cargo ship through an increasingly dangerous flight lane, collecting resources and power-ups while dodging hazards. The start page is one scene: the ship stands in its hangar, and Start engine flies it through the gate into the run.

## Player Goals

- Survive as long as possible.
- Collect cargo and data caches.
- Maintain fuel.
- Avoid damage.
- Use power-ups at the right time.
- Beat the previous best score.
- Unlock achievements and ship skins.
- Climb the leaderboard of the month when the backend is online.

## Controls

- Left/right arrow keys or A and D steer the ship.
- Pointer and touch input steer by screen side.
- `P`, `Space`, or `Escape` toggles pause. Leaving the tab pauses too.
- On-screen buttons control pause, sound, and music.

## Core Loop

1. Launch from the hangar.
2. Read the HUD: hull, fuel, score, cargo, time, distance, and power-up status.
3. Dodge hazards while collecting resources.
4. The game gradually increases speed and spawn pressure.
5. Power-ups create temporary survival windows or score opportunities.
6. A run ends when hull or fuel reaches zero.
7. The Game Over screen reports run stats and unlocks.
8. The player returns to upgrades, Records, Hangar, leaderboard, or restarts.

## Difficulty Progression

Difficulty scales through:

- Increasing base world speed.
- Shorter spawn intervals over time.
- Additional pressure spawns later in a run.
- More hazard variety as the run continues.

The early game gives new players time to learn the lane movement. The mid-game introduces faster debris and mines. The late game increases pressure through denser and faster object patterns.

## Objects

### Hazards

- **Asteroid:** baseline obstacle and damage source.
- **Mine:** heavier damage, slower drift, high threat.
- **Debris:** faster and lighter, creates quick reaction tests.

### Collectibles

- **Cargo:** main credit and cargo-count collectible.
- **Data Cache:** higher-value cargo variant.
- **Fuel Cell:** replenishes fuel and extends a run.

### Power-Ups

- **Shield:** absorbs collisions.
- **Magnet:** pulls nearby collectibles.
- **Double Score:** doubles cargo/data rewards.
- **Slow Motion:** slows world movement temporarily.

## Scoring

The score is built from:

- Distance.
- Credits collected.
- Cargo secured.
- Time survived.

The score model rewards both survival and active collection.

## HUD

The HUD prioritizes readability during fast motion:

- Hull bar.
- Fuel bar.
- Pilot rank bar.
- Distance.
- Credits.
- Score.
- Active power-up timer.
- Pause/sound/music controls.

## Game Over

The Game Over screen is a performance recap:

- Score, and the best one so far. A record or the first place of the season takes the place of "Critical failure".
- Distance.
- Time.
- Cargo.
- Credits.
- New achievements, skins, and mission rewards.

## Meta Progression

### Upgrades

- Deflector Shields increase max hull.
- Plasma Fuel Core increases max fuel.

### Achievements

17 in six groups, from the first crate to winning a season. The three dots in an emblem say how hard it is. The list is in `lib/achievements.ts` and `RecordsScreen.tsx`.

### Missions

Three a day bring a pilot back: one for a single long flight, one for cargo of the whole day, and one that changes between runs, time and distance. Together they give 95 to 150 credits. All can be reached in a few runs.

The long way has nine steps that are paid once. The first ones are for beginners, and about every second run of a good pilot with an upgraded ship reaches the last ones ([measured](measurements.md#how-far-a-run-goes)).

### Hangar

Ship skins create lightweight replay goals:

- Standard Courier: default.
- Pulse Runner: reach 500m.
- Aureate Hauler: collect 10 cargo in one run.
- Void Ace: survive 90 seconds.

Three paints cost SCR instead: Liquid Steel (100), Northern Light (250) and Ember Core (500). They give withdrawing a purpose and no advantage in a run.

## Audio and Visual Feedback

The game uses:

- Light as a sign: what glows is worth collecting, what is dark is dangerous.
- A launch out of the hangar, and engine flames that follow the steering.
- Explosions with a flash, a ring, sparks and smoke, larger for a mine.
- Camera shake and a red veil on collision. Both are left out if the system asks for less motion.
- Floating text for pickups and hazards.
- WebAudio tones for the launch, cargo, fuel, power-ups, and collisions. No noise: the launch is a rising chord, a collision a deep, soft boom.
- Calm music in D major at 66 beats per minute, played by the browser from notes in `game/music.ts`: chords, a bass, a pulse, and a melody with an echo. Nine sections take about four minutes, and two of them have no melody. Each comes back with another pulse. In the first 90 seconds of a run the pulse gets twice as fast and the bass begins to move. A pause keeps the place, and a new run begins with the next section.
- The music stays below the effects. [Measurements](measurements.md#music-and-effects) has the numbers.
- A sky with nebulae, and stars and dust in front of it that move faster the nearer they are.

## Deployment Design

The game is designed to be playable from GitHub Pages as a static app. Backend features enhance persistence and multiplayer feel, but core gameplay does not depend on them.
