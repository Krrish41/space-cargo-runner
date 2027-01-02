/**
 * How far pilots of different skill come, as a base for the targets of the missions and achievements.
 * The runs are flown with the rules of the game by the test pilot, who steers wrong for a third of a second now and then.
 */
import { fieldFor, RULES_VERSION } from '../../packages/shared/src/sim';
import type { Direction } from '../../packages/shared/src/sim';
import { autopilot, fly } from '../../e2e/autopilot';
import { computer, report, today } from './report';

const RUNS = 3000;
const WINDOWS = [[360, 740], [393, 659], [412, 839], [740, 360], [820, 1180], [1280, 800], [1366, 768], [1920, 1080]];
/** Slips: how many wrong moves in a minute, on average. */
const PILOTS = [
  { name: 'Beginner, first ship', slips: 60, level: 1 },
  { name: 'Practised, first ship', slips: 12, level: 1 },
  { name: 'Good, shield and fuel at level 3', slips: 2, level: 3 },
];
const MEASURES = [
  ['Distance', 'distance', 'm'],
  ['Cargo', 'cargoCollected', ''],
  ['Time', 'timeSurvived', ' s'],
] as const;

const pick = <T,>(from: T[]): T => from[Math.floor(Math.random() * from.length)];

const rows = PILOTS.map(({ name, slips, level }) => {
  const runs = Array.from({ length: RUNS }, () => {
    const [width, height] = pick(WINDOWS);
    const setup = {
      rules: RULES_VERSION, seed: Math.floor((Math.random() - 0.5) * 2 ** 32), ...fieldFor(width, height),
      shieldLevel: level, fuelLevel: level, gold: false, speedScale: 1, spawnScale: 1,
    };
    let slip = 0;
    let wrong: Direction = 0;
    return fly(setup, (run) => {
      if (slip > 0) slip -= 1;
      else if (Math.random() < slips / 3600) {
        slip = 20;
        wrong = pick<Direction>([-1, 0, 1]);
      }
      return slip > 0 ? wrong : autopilot(run);
    }).totals;
  });
  const cells = MEASURES.map(([, field, unit]) => {
    const sorted = runs.map((run) => run[field]).sort((a, b) => a - b);
    const at = (share: number) => `${Math.round(sorted[Math.round((RUNS - 1) * share)]).toLocaleString('en-US')}${unit}`;
    return `${at(0.25)} / ${at(0.5)} / ${at(0.9)}`;
  });
  return `| ${name} | ${cells.join(' | ')} |`;
});

report('targets', null, `
| Pilot | ${MEASURES.map(([title]) => title).join(' | ')} |
| :--- | ---: | ---: | ---: |
${rows.join('\n')}

Each cell says what three of four runs reach, what every second run reaches, and what one of ten reaches. ${RUNS.toLocaleString('en-US')} runs for each pilot, flown with the rules of the game on eight window sizes, each with a random seed. The pilots are the test pilot, who steers wrong for a third of a second on average ${PILOTS.map(({ slips }) => slips).join(', ')} times a minute. They are programs, not people.

Measured on ${today()} by \`scripts/measure/targets.ts\`: ${computer()}.
`);
