# Measurements

The scripts in `scripts/measure` write every number on this page themselves. Run one again and its section is replaced, here and in the README.

| Command | Needs |
| :--- | :--- |
| `npm run measure:leaderboard` | `npm run test:db` first |
| `npm run measure:live` | `npm run test:db` first |
| `npm run measure:replay` | Edge (Windows) or Chrome. For other browsers name them: `npm run measure:replay -- msedge webkit firefox` |
| `npm run measure:sound` | Edge (Windows) or Chrome |
| `npm run measure:targets` | |

The first two use a database of their own, `scr_measure_test`, and never the one from your `.env`. Times depend on the computer, so close what else is running first.

## Season board

<!-- leaderboard -->
| How the season board is read | Time |
| :--- | ---: |
| Worked out from all runs each time | 151 ms (133 to 180) |
| From `SeasonScore`, without its index | 19 ms (18 to 21) |
| From `SeasonScore`, with its index | 3.5 ms (3.0 to 4.3) |

One read is the ten best pilots of a full month and the winner of the month before, asked by the code of the server. The first number is the median of 200 reads (30 for the two slow ways), and nine of ten reads lie in the range behind it. The database held 1,000,000 runs of 50,000 pilots from 180 days, which gives 289,167 rows in `SeasonScore`. The runs are made up. Entering the runs of two months again, as the server does when it starts, took 3.0 seconds.

Measured on 1 January 2027 by `scripts/measure/leaderboard.ts`: 12th Gen Intel Core i7-12700H, Windows 11 Pro, Node 24.19.0, PostgreSQL 16.16 in Docker. Before it started, the processor was 14 % busy.
<!-- /leaderboard -->

## Live leaderboard

<!-- live -->
| Connected players | Until all of them have the new score | From the first to the last of them |
| ---: | ---: | ---: |
| 100 | 31 ms (24 to 40) | 1.9 ms (1.6 to 3.1) |
| 250 | 37 ms (23 to 46) | 4.6 ms (4.2 to 6.2) |
| 500 | 39 ms (32 to 55) | 8.9 ms (7.9 to 13.2) |

The clock starts when a finished run is sent to the server. In that time the server plays the run again, saves it, and tells every connected player. The first number is the median of 20 runs, and nine of ten runs lie in the range behind it. Server, database, and players were on the same computer, so the time through the internet comes on top.

Measured on 1 January 2027 by `scripts/measure/live.ts`: 12th Gen Intel Core i7-12700H, Windows 11 Pro, Node 24.19.0. Before it started, the processor was 24 % busy.
<!-- /live -->

## Music and effects

<!-- sound -->
| Sound | Highest peak | Loudest 0.05 s | Noise | Above 4 kHz | Sharpest edge |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Music, 5 minutes | -13.7 dB | -22.9 dB | 0.0000 | 0.000 % | 0.0020 |
| Music, stopped after 8 s | -14.5 dB | -23.1 dB | 0.0000 | 0.000 % | 0.0011 |
| Start of the engine | -9.0 dB | -15.1 dB | 0.0000 | 0.000 % | 0.0002 |
| A hit | -11.4 dB | -19.5 dB | 0.0000 | 0.000 % | 0.0017 |
| The end of the ship | -8.1 dB | -14.6 dB | 0.0000 | 0.000 % | 0.0029 |
| Cargo picked up | -12.5 dB | -21.9 dB | 0.0000 | 0.071 % | 0.0162 |
| For comparison: white noise | -20.0 dB | -24.6 dB | 0.5820 | 81.821 % | 0.3905 |

0 dB is the loudest a computer can play. "Noise" says how evenly the sound fills the range from 100 Hz to 8 kHz: hiss comes out as in the last row, a pure tone near 0. "Sharpest edge" is the largest bend between three samples, and a click would stand out there. Nineteen of twenty moments of the music are quieter than -25.7 dB, which is 3.8 dB below the quietest of these effects at its loudest. Its sections are on average -29.3, -29.2, -29.2, -29.3, -29.2, -29.9, -29.3, -29.2, -29.9, -29.2 dB loud, the last one being the first again.

These are numbers, not ears: they say that nothing hisses, clips or clicks, not that it sounds good.

Measured on 2 January 2027 by `scripts/measure/sound.ts`, rendered by Edge or Chrome 159.0.4402.78 with the code of the game.
<!-- /sound -->

## How far a run goes

The targets of the missions and achievements come from this table.

<!-- targets -->
| Pilot | Distance | Cargo | Time |
| :--- | ---: | ---: | ---: |
| Beginner, first ship | 2,599m / 3,387m / 4,934m | 15 / 22 / 37 | 42 s / 51 s / 71 s |
| Practised, first ship | 4,011m / 5,019m / 7,850m | 28 / 39 / 65 | 59 s / 72 s / 107 s |
| Good, shield and fuel at level 3 | 11,047m / 15,797m / 25,282m | 94 / 126 / 203 | 147 s / 207 s / 325 s |

Each cell says what three of four runs reach, what every second run reaches, and what one of ten reaches. 3,000 runs for each pilot, flown with the rules of the game on eight window sizes, each with a random seed. The pilots are the test pilot, who steers wrong for a third of a second on average 60, 12, 2 times a minute. They are programs, not people.

Measured on 2 January 2027 by `scripts/measure/targets.ts`: 12th Gen Intel Core i7-12700H, Windows 11 Pro, Node 24.19.0.
<!-- /targets -->

## Replay check

<!-- replay -->
| Honest runs, flown in | Runs | Refused | Accepted with another score |
| :--- | ---: | ---: | ---: |
| msedge 159.0.4402.78 | 4,000 | 0 | 0 |
| webkit 27.2 | 4,000 | 0 | 0 |
| firefox 162.0.1 | 4,000 | 0 | 0 |

| Changed afterwards | Runs | Refused | Same score | Lower score | Higher score |
| :--- | ---: | ---: | ---: | ---: | ---: |
| One second longer | 12,000 | 12,000 | 0 | 0 | 0 |
| One second shorter | 12,000 | 12,000 | 0 | 0 | 0 |
| One more shield level than bought | 12,000 | 12,000 | 0 | 0 | 0 |
| One more fuel level than bought | 12,000 | 12,000 | 0 | 0 | 0 |
| Another playing field | 12,000 | 11,998 | 0 | 2 | 0 |
| The steering of another run | 12,000 | 12,000 | 0 | 0 | 0 |
| One turn in the other direction | 12,000 | 7,661 | 2,711 | 1,207 | 421 |

Every run was flown inside the browser, with the rules of the game and a test pilot who also makes mistakes: on nine window sizes, with different ships, each with a random seed. Then the code of the server played it again in Node. The changed runs are the same runs with one thing altered. A score that somebody writes into the request is not in the table, because the server never reads it.

A changed run is accepted only if its steering really leads to an end at that moment. It then gets the score that this steering gives and no other. So the 421 with a higher score are runs that somebody could have flown like that.

Checked on 31 December 2026 by `scripts/measure/replay.ts`: 12th Gen Intel Core i7-12700H, Windows 11 Pro, Node 24.19.0.
<!-- /replay -->
