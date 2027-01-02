# Game Guide

## Overview

Space Cargo Runner is an endless arcade survival game. The player pilots a cargo ship through a dangerous space lane, collecting valuable cargo while managing hull integrity, fuel, speed, hazards, and temporary power-ups.

Live game:

```text
https://krrish41.github.io/space-cargo-runner/
```

The GitHub Pages build is playable as a static site. If the hosted backend is asleep or unavailable, you can still play: finished runs are kept in the browser and sent later.

## Core Loop

1. Press Start engine. The ship flies out of the hangar into the run.
2. Steer left and right with the arrow keys, A and D, pointer, or touch input.
3. Collect cargo, data caches, fuel, and power-ups.
4. Dodge asteroids, mines, and debris.
5. Survive as long as possible while score, distance, cargo, and time climb.
6. Review the Game Over report, unlock achievements/skins, and start again.

## Controls

- `Left Arrow` or `A`: move left.
- `Right Arrow` or `D`: move right.
- Pointer/touch left side: move left.
- Pointer/touch right side: move right.
- `P`, `Space`, or `Escape`: pause/resume. `Escape` also leaves a menu screen.
- Leaving the browser tab pauses the run.
- On-screen pause, sound, and music buttons are available during play.

## Hazards

- **Asteroid:** Standard obstacle. A hit costs 25 hull.
- **Mine:** Slower. A hit costs 50 fuel.
- **Debris:** Faster, with more sideways drift. A hit costs 12 fuel and knocks the ship off course.

After a hit the ship cannot be hurt again for one second. Hazards have no light around them. Everything with a glow is worth collecting.

The game gradually increases speed and spawn pressure over time, with extra pressure spawns appearing deeper into a run.

## Collectibles

- **Cargo:** 10 credits and 1 cargo.
- **Data Cache:** 30 credits and 3 cargo.
- **Fuel Cell:** Restores 30 fuel.

## Power-Ups

- **Shield:** No damage from any hit for 9 seconds.
- **Magnet:** Pulls nearby cargo, fuel, and power-ups toward the ship for 8 seconds.
- **Double Score:** Doubles the credits from cargo for 8.5 seconds.
- **Slow Motion:** Slows the world for 5.5 seconds.

The HUD displays the active power-up and remaining time. Several can run at once; the HUD shows the one that lasts longest.

## Scoring and Run Stats

Score = metres + credits x 10 + cargo x 25 + seconds survived. Every 10 points give 1 XP.

The Game Over screen reports:

- Score, and your best one. A new record or the first place of the season is the headline.
- How the run ended: hull at zero or out of fuel, and what took the last of it.
- Distance.
- Time Survived.
- Cargo.
- Credits.
- Newly unlocked achievements, skins, and mission rewards.

Credits, XP, best score, upgrades, paints, missions, and achievements are kept by the server. Settings and the chosen skin are kept in the browser.

## Leaderboard

Ranks shows the ten best pilots of the season, of the last 7 days, and of all time. A season is one calendar month and starts at midnight UTC on the 1st. The board says how long the season still runs and who won the last one. New scores appear while you look at it.

The start page shows the three best flights of all time, your own best, and the time left in the season. While the free server wakes up, these are the records from your last visit, with their date.

## Progression

### Upgrades

The Ship Upgrades screen currently supports:

- **Deflector Shields:** increases maximum hull integrity.
- **Plasma Fuel Core:** increases maximum fuel capacity.

### Records

The Records screen shows:

- **Missions of today:** three each day, the same for every pilot, for up to 150 credits together. New ones come at midnight UTC. "In one run" means the best single run of the day, "today" adds up all runs of the day. The start page shows them too.
- **The long way:** distance, cargo and time in one run, with three steps each. Each step is paid once.
- **Achievements:** 17 in six groups, for first flights, distance, cargo, endurance, seasons, and the hangar and wallet. A locked one shows how far you are.

| The long way | First step | Second step | Third step |
| :--- | :--- | :--- | :--- |
| Distance | 750m: 75 XP | 5,000m: 150 credits | 15,000m: 300 credits |
| Cargo | 12: 120 credits | 40: 150 credits | 120: 300 credits |
| Time | 45s: 75 XP | 90s: Void Ace skin | 200s: 300 credits |

### Hangar

The Hangar contains unlockable skins:

- Standard Courier: unlocked by default.
- Pulse Runner: unlocked by reaching 500m.
- Aureate Hauler: unlocked by collecting 10 cargo in one run. It steers slightly faster.
- Void Ace: unlocked by surviving 90 seconds.

Below them are three paints for SCR, the token you get when you withdraw credits:

- Liquid Steel: 100 SCR.
- Northern Light: 250 SCR.
- Ember Core: 500 SCR.

A tap shows a paint on your ship before you pay. Buying needs a linked wallet and a little SCAI for the network fee. The SCR are destroyed: nobody gets them, and you cannot get them back. A paint changes the hull, the engine flame and the mark beside your name on the leaderboard, but nothing about how the ship flies. It belongs to your pilot, so you have it on every device.

## Technical Documentation

- [Architecture](architecture.md): how the game, the server, and the deployment work.
- [Testing](testing.md): test commands and ports.
- [Deployment](deployment.md): how it is published.
- [README](../README.md): local setup.
