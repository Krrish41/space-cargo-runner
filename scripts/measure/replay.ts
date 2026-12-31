/**
 * How well the server tells honest runs from changed ones: `npm run measure:replay -- msedge webkit firefox`.
 *
 * Every run is flown inside a real browser, with the rules that the game uses there. Then the code of the
 * server plays it again in Node. No database is needed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium, firefox, webkit } from '@playwright/test';
import type { RunTicket, Ship } from '@prisma/client';
import ts from 'typescript';
import { flyAgain, readRun } from '../../apps/backend/src/lib/runs';
import type { RunTotals } from '../../apps/backend/src/lib/runs';
import type * as Autopilot from '../../e2e/autopilot';
import type * as Rules from '../../packages/shared/src/sim';
import type { RunSetup } from '../../packages/shared/src/sim';
import { computer, report, today } from './report';

const RUNS_PER_BROWSER = 4000;
const PAGES = 'http://measure.invalid/';

interface Flight {
  setup: RunSetup;
  steering: string;
  ticks: number;
  totals: RunTotals;
}

/** Runs in the page: whole runs on many screens and ships, flown by a pilot who also makes mistakes. */
async function flyMany([pages, count, first]: [string, number, number]): Promise<Flight[]> {
  const { fieldFor, RULES_VERSION } = await import(`${pages}packages/shared/src/sim`) as typeof Rules;
  const { autopilot, fly } = await import(`${pages}e2e/autopilot`) as typeof Autopilot;
  const pick = <T,>(from: T[]): T => from[Math.floor(Math.random() * from.length)];
  return Array.from({ length: count }, (_, i) => {
    const [width, height] = pick([[360, 740], [393, 659], [412, 839], [740, 360], [820, 1180], [1280, 800], [1366, 768], [1920, 1080], [3440, 1440]]);
    const setup = {
      rules: RULES_VERSION, seed: Math.floor((Math.random() - 0.5) * 2 ** 32), ...fieldFor(width, height),
      shieldLevel: 1 + ((first + i) % 5), fuelLevel: 1 + ((first + i) % 3), gold: i % 4 === 0, speedScale: 1, spawnScale: 1,
    };
    const carelessness = pick([0, 0.02, 0.2]);
    let slip = 0;
    let wrong: Rules.Direction = 0;
    const flight = fly(setup, (run) => {
      if (slip > 0) slip -= 1;
      else if (Math.random() < carelessness / 10) {
        slip = 20;
        wrong = pick<Rules.Direction>([-1, 0, 1]);
      }
      return slip > 0 ? wrong : autopilot(run);
    });
    return { setup, ...flight };
  });
}

/** What the server says to a run: its result, or null if it refuses the run. The ticket and the ship are what the server knows. */
function check({ setup }: Flight, sent: Partial<RunSetup> & { ticks: number; steering: string }): RunTotals | null {
  const runId = crypto.randomUUID();
  const ticket: RunTicket = { id: runId, userId: 'pilot', seed: setup.seed, speedScale: setup.speedScale, spawnScale: setup.spawnScale, createdAt: new Date() };
  const ship = { shieldLevel: setup.shieldLevel, fuelLevel: setup.fuelLevel } as Ship;
  const run = readRun({ ...setup, ...sent, runId }, ticket, { createdAt: new Date(0), ship });
  return typeof run === 'string' ? null : flyAgain(run);
}

const other = (symbol: string) => (symbol === '<' ? '>' : '<');

/** The ways to change a run. Each keeps the rest of the run as it was. */
const CHANGES: [string, (flight: Flight, donor: Flight) => Partial<RunSetup> & { ticks: number; steering: string }][] = [
  ['One second longer', ({ steering, ticks }) => ({ steering, ticks: ticks + 60 })],
  ['One second shorter', ({ steering, ticks }) => ({ steering, ticks: ticks - 60 })],
  ['One more shield level than bought', ({ steering, ticks, setup }) => ({ steering, ticks, shieldLevel: setup.shieldLevel + 1 })],
  ['One more fuel level than bought', ({ steering, ticks, setup }) => ({ steering, ticks, fuelLevel: setup.fuelLevel + 1 })],
  ['Another playing field', ({ steering, ticks, setup }) => ({ steering, ticks, width: setup.width === 1000 ? 1100 : 1000 })],
  ['The steering of another run', ({ ticks }, donor) => ({ steering: donor.steering, ticks })],
  ['One turn in the other direction', ({ steering, ticks }) => {
    const turns = [...steering.matchAll(/[<>]/g)];
    const { index } = turns[Math.floor(Math.random() * turns.length)];
    return { ticks, steering: steering.slice(0, index) + other(steering[index]) + steering.slice(index + 1) };
  }],
];

const scoreOf = ({ distance, coins, cargoCollected, timeSurvived }: RunTotals) => distance + coins * 10 + cargoCollected * 25 + timeSurvived;

async function main() {
  const wanted = process.argv.slice(2);
  if (wanted.length === 0) wanted.push(process.platform === 'win32' ? 'msedge' : 'chrome');
  const browsers: { name: string; honest: number; refused: number; different: number }[] = [];
  const changed = CHANGES.map(([what]) => ({ what, sent: 0, refused: 0, same: 0, lower: 0, higher: 0 }));

  for (const name of wanted) {
    const browser = name === 'webkit' ? await webkit.launch() : name === 'firefox' ? await firefox.launch() : await chromium.launch({ channel: name });
    const page = await browser.newPage();
    // The page gets the same source files, only without the types.
    await page.route(`${PAGES}**`, (route) => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (!file) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Runs</title>' });
      const { outputText } = ts.transpileModule(fs.readFileSync(`${file}.ts`, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
      return route.fulfill({ contentType: 'text/javascript', body: outputText });
    });
    await page.goto(PAGES);
    // tsx marks every function with this helper, which exists only in Node.
    await page.evaluate('globalThis.__name = (marked) => marked');
    const result = { name: `${name} ${browser.version()}`, honest: 0, refused: 0, different: 0 };
    for (let done = 0; done < RUNS_PER_BROWSER; done += 100) {
      const flights = await page.evaluate(flyMany, [PAGES, 100, done] as [string, number, number]);
      for (const [i, flight] of flights.entries()) {
        const { steering, ticks, totals } = flight;
        const seen = check(flight, { steering, ticks });
        result.honest += 1;
        if (!seen) result.refused += 1;
        else if (scoreOf(seen) !== scoreOf(totals)) result.different += 1;

        const donor = flights[(i + 1) % flights.length];
        for (const [c, [, change]] of CHANGES.entries()) {
          if (!/[<>]/.test(steering)) continue;
          const answer = check(flight, change(flight, donor));
          const row = changed[c];
          row.sent += 1;
          if (!answer) row.refused += 1;
          else if (scoreOf(answer) === scoreOf(totals)) row.same += 1;
          else if (scoreOf(answer) < scoreOf(totals)) row.lower += 1;
          else row.higher += 1;
        }
      }
    }
    browsers.push(result);
    await browser.close();
  }

  const n = (value: number) => value.toLocaleString('en');
  const total = (rows: Record<string, unknown>[], key: string) => rows.reduce((sum, row) => sum + (row[key] as number), 0);
  const [honest, refused, different] = ['honest', 'refused', 'different'].map((key) => total(browsers, key));
  const [sent, caught] = ['sent', 'refused'].map((key) => total(changed, key));
  report(
    'replay',
    `Of ${n(honest)} honest runs, flown by a test pilot in ${wanted.length} browser${wanted.length === 1 ? '' : 's'}, the server refused ${n(refused)} and gave ${n(different)} another score. Of ${n(sent)} runs that were changed afterwards it refused ${n(caught)}. Only ${n(total(changed, 'higher'))} got a higher score, each with steering that really leads there.`,
    `
| Honest runs, flown in | Runs | Refused | Accepted with another score |
| :--- | ---: | ---: | ---: |
${browsers.map((row) => `| ${row.name} | ${n(row.honest)} | ${n(row.refused)} | ${n(row.different)} |`).join('\n')}

| Changed afterwards | Runs | Refused | Same score | Lower score | Higher score |
| :--- | ---: | ---: | ---: | ---: | ---: |
${changed.map((row) => `| ${row.what} | ${n(row.sent)} | ${n(row.refused)} | ${n(row.same)} | ${n(row.lower)} | ${n(row.higher)} |`).join('\n')}

Every run was flown inside the browser, with the rules of the game and a test pilot who also makes mistakes: on nine window sizes, with different ships, each with a random seed. Then the code of the server played it again in Node. The changed runs are the same runs with one thing altered. A score that somebody writes into the request is not in the table, because the server never reads it.

A changed run is accepted only if its steering really leads to an end at that moment. It then gets the score that this steering gives and no other. So the ${n(total(changed, 'higher'))} with a higher score are runs that somebody could have flown like that.

Checked on ${today()} by \`scripts/measure/replay.ts\`: ${computer()}.`,
  );
}

void main();
