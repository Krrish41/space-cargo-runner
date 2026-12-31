# Game Guide

## Overview

Space Cargo Runner is an endless arcade survival game with a neon cockpit interface. The player pilots a cargo ship through a dangerous space lane, collecting valuable cargo while managing hull integrity, fuel, speed, hazards, and temporary power-ups.

Live game:

```text
https://krrish41.github.io/space-cargo-runner/
```

The GitHub Pages build is playable as a static site. If the hosted backend is asleep or unavailable, you can still play: finished runs are kept in the browser and sent later.

## Core Loop

1. Start a run from the cockpit dashboard.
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
- **Mine:** Slower, and glows when you are close. A hit costs 50 fuel.
- **Debris:** Faster, with more sideways drift. A hit costs 12 fuel and knocks the ship off course.

After a hit the ship cannot be hurt again for one second.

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

- Final Score.
- Best Score.
- Distance.
- Time Survived.
- Cargo.
- Credits.
- Newly unlocked achievements, skins, and mission rewards.

Credits, XP, best score, and upgrades are kept by the server. Settings, achievements, skins, and completed missions are kept in the browser.

## Progression

### Upgrades

The Ship Upgrades screen currently supports:

- **Deflector Shields:** increases maximum hull integrity.
- **Plasma Fuel Core:** increases maximum fuel capacity.

### Records

The Records screen includes achievements and mission progress:

- First cargo secured.
- 500m run.
- 10 cargo in one run.
- 60 second survival.
- Mission targets for distance, cargo, and survival time. Each mission pays its reward once.

### Hangar

The Hangar contains unlockable skins:

- Standard Courier: unlocked by default.
- Pulse Runner: unlocked by reaching 500m.
- Aureate Hauler: unlocked by collecting 10 cargo in one run. It steers slightly faster.
- Void Ace: unlocked by surviving 90 seconds.

## Technical Documentation

- [Architecture](architecture.md): how the game, the server, and the deployment work.
- [Testing](testing.md): test commands and ports.
- [Deployment](deployment.md): how it is published.
- [README](../README.md): local setup.
