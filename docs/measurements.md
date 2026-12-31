# Measurements

The scripts in `scripts/measure` write every number on this page themselves. Run one again and its section is replaced, here and in the README.

| Command | Needs |
| :--- | :--- |
| `npm run measure:leaderboard` | `npm run test:db` first |
| `npm run measure:live` | `npm run test:db` first |
| `npm run measure:replay` | Edge (Windows) or Chrome. For other browsers name them: `npm run measure:replay -- msedge webkit firefox` |

They use a database of their own, `scr_measure_test`, and never the one from your `.env`. Times depend on the computer, so close what else is running first.

## Season board

<!-- leaderboard -->
Not measured yet. The time counts only on a quiet computer.
<!-- /leaderboard -->

## Live leaderboard

<!-- live -->
Not measured yet. The time counts only on a quiet computer.
<!-- /live -->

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

A changed run is accepted only if its steering really leads to an end at that moment. It then gets the score that this steering gives and no other, so 421 of them with a higher score are runs that somebody could have flown like that.

Checked on 31 December 2026 by `scripts/measure/replay.ts`: 12th Gen Intel Core i7-12700H, Windows 11 Pro, Node 24.19.0.
<!-- /replay -->
