import { describe, expect, test } from 'vitest';
import { fieldFor, isField, MAX_TICKS, POWER_UP_SECONDS, replayRun, RULES_VERSION, Simulation, SteeringLog, TICKS_PER_SECOND } from 'shared';
import type { Direction, Entity, EntityKind, RunSetup } from 'shared';
import { autopilot } from '../../../e2e/autopilot';

const SETUP: RunSetup = { rules: RULES_VERSION, seed: 7, width: 1280, height: 800, shieldLevel: 1, fuelLevel: 1, gold: false, speedScale: 1, spawnScale: 1 };

/** A run in which nothing appears by itself. */
function quietRun(more: Partial<RunSetup> = {}) {
  const sim = new Simulation({ ...SETUP, ...more });
  Object.assign(sim, { spawn: () => undefined });
  return sim;
}

function put(sim: Simulation, kind: EntityKind, dx = 0, dy = 0, more: Partial<Entity> = {}) {
  const x = sim.shipX + dx;
  const y = sim.shipY + dy;
  sim.entities.push({ kind, x, y, lastX: x, lastY: y, size: 82, reach: 30, round: false, speed: 0, drift: 0, spin: 0, bornAt: 0, armed: false, ...more });
}

function wait(sim: Simulation, seconds: number, direction: Direction = 0) {
  for (let i = 0; i < Math.round(seconds * TICKS_PER_SECOND); i += 1) sim.step(direction);
}

function fly(setup: RunSetup, steer: (sim: Simulation) => Direction = autopilot) {
  const sim = new Simulation(setup);
  const log = new SteeringLog();
  while (!sim.over) {
    const direction = steer(sim);
    log.add(direction);
    sim.step(direction);
  }
  return { sim, steering: log.toString() };
}

describe('playing a run again', () => {
  test('gives exactly the same result, on every kind of field', () => {
    for (let seed = -40; seed < 40; seed += 1) {
      const setup = { ...SETUP, seed, ...(seed % 2 ? { width: 480, height: 977 } : { gold: true, fuelLevel: 3 }) };
      const { sim, steering } = fly(setup);
      expect(replayRun(setup, steering, sim.tick)?.totals()).toEqual(sim.totals());
    }
  });

  test('a known run keeps its result', () => {
    // If this fails, the rules have changed: raise RULES_VERSION, keep the old rules working, and add the new numbers.
    const known = fly(SETUP).sim;
    expect([known.tick, known.totals(), known.failure]).toMatchInlineSnapshot(`
      [
        6300,
        {
          "cargoCollected": 47,
          "coins": 570,
          "distance": 7637,
          "timeSurvived": 105,
        },
        "REASON: FUEL DEPLETED",
      ]
    `);
    const { sim } = fly({ ...SETUP, rules: 1 });
    expect([sim.tick, sim.totals(), sim.failure]).toMatchInlineSnapshot(`
      [
        7260,
        {
          "cargoCollected": 41,
          "coins": 430,
          "distance": 8917,
          "timeSurvived": 121,
        },
        "REASON: FUEL DEPLETED",
      ]
    `);
  });

  test('fails for any other steering, length or setup', () => {
    const { sim, steering } = fly(SETUP);
    expect(replayRun(SETUP, steering, sim.tick)).not.toBeNull();
    expect(replayRun(SETUP, steering, sim.tick + 1)).toBeNull();
    expect(replayRun(SETUP, steering, sim.tick - 1)).toBeNull();
    expect(replayRun(SETUP, `${steering}9<`, sim.tick)).toBeNull();
    expect(replayRun(SETUP, steering.slice(0, steering.length / 2), sim.tick)).toBeNull();
    expect(replayRun({ ...SETUP, seed: 8 }, steering, sim.tick)).toBeNull();
    for (const text of ['<', '1e', '1e<<', 'constructor|', '-1<', '1.5>', '1e<\n']) expect(replayRun(SETUP, text, sim.tick), text).toBeNull();
  });

  test('ends within the longest allowed time', () => {
    const sim = quietRun();
    Object.assign(sim, { drainFuel: () => undefined });
    while (!sim.over) sim.step(0);
    expect(sim.tick).toBe(MAX_TICKS);
  });
});

describe('the rules', () => {
  test('the ship steers, stops at the edge, and the gold skin is faster', () => {
    const sim = quietRun();
    wait(sim, 0.5, -1);
    expect(sim.shipX).toBeCloseTo(640 - 210, 5);
    wait(sim, 5, 1);
    expect(sim.shipX).toBeLessThan(1280);
    expect(sim.shipX).toBeGreaterThan(1280 - 60);
    const gold = quietRun({ gold: true });
    wait(gold, 0.5, -1);
    expect(gold.shipX).toBeCloseTo(640 - 227, 5);
  });

  test('cargo gives credits, and twice as many with the multiplier', () => {
    const sim = quietRun();
    put(sim, 'Cargo');
    sim.step(0);
    expect([sim.coins, sim.cargo]).toEqual([10, 1]);
    expect(sim.events).toEqual([{ type: 'cargo', big: false, double: false }]);
    put(sim, 'Double Score');
    sim.step(0);
    put(sim, 'Data cache');
    sim.step(0);
    expect([sim.coins, sim.cargo]).toEqual([70, 4]);
    wait(sim, POWER_UP_SECONDS['Double Score']);
    put(sim, 'Cargo');
    sim.step(0);
    expect(sim.coins).toBe(80);
  });

  test('a shield holds, and the ship can be hurt again after it', () => {
    const sim = quietRun({ fuelLevel: 5 });
    const hit = () => {
      put(sim, 'Asteroid');
      sim.step(0);
      sim.entities.length = 0;
      return sim.health;
    };
    expect(hit()).toBe(75);
    expect(hit()).toBe(75); // a short grace period after each hit
    // A shield picked up right after a hit used to make the ship invincible for good.
    put(sim, 'Shield');
    sim.step(0);
    wait(sim, 2);
    expect(hit()).toBe(75);
    wait(sim, POWER_UP_SECONDS.Shield);
    expect(hit()).toBe(50);
  });

  test('mines and debris cost fuel, and debris pushes the ship', () => {
    const sim = quietRun();
    put(sim, 'Debris');
    sim.step(0);
    const before = sim.shipX;
    wait(sim, 0.1);
    expect(sim.fuel).toBe(88);
    expect(Math.abs(sim.shipX - before)).toBeGreaterThan(20);
    wait(sim, 1.1);
    put(sim, 'Mine', 0, -140);
    sim.step(0);
    expect(sim.entities[0].armed).toBe(true);
    put(sim, 'Mine');
    sim.step(0);
    expect(sim.fuel).toBeLessThan(40);
    expect(sim.over).toBe(false);
    wait(sim, 1.1);
    put(sim, 'Mine');
    sim.step(0);
    expect(sim.failure).toBe('REASON: CATASTROPHIC DETONATION');
  });

  test('fuel runs out, and a tank does not overfill', () => {
    const sim = quietRun();
    put(sim, 'Fuel');
    sim.step(0);
    expect(sim.fuel).toBe(100);
    while (!sim.over) sim.step(0);
    expect(sim.failure).toBe('REASON: FUEL DEPLETED');
    expect(sim.elapsedMs / 1000).toBeGreaterThan(30);
  });

  test('the magnet pulls pickups but no hazards, and slow motion slows both', () => {
    const sim = quietRun();
    put(sim, 'Magnet');
    sim.step(0);
    put(sim, 'Fuel', 150, 0);
    put(sim, 'Asteroid', -150, 0);
    wait(sim, 0.1);
    const [fuel, rock] = sim.entities;
    expect(fuel.x - sim.shipX).toBeLessThan(140);
    expect(rock.x).toBe(sim.shipX - 150);
    const speed = sim.worldSpeed;
    put(sim, 'Slow Motion');
    sim.step(0);
    expect(sim.worldSpeed).toBeLessThan(speed * 0.6);
  });

  test('hitboxes are centred on the picture', () => {
    for (const [round, corner] of [[false, true], [true, false]] as const) {
      for (const side of [-1, 1]) {
        const touches = (dx: number, dy: number) => {
          const sim = quietRun();
          put(sim, 'Cargo', dx * side, dy * side, { round, reach: 32 });
          sim.step(0);
          return sim.cargo === 1;
        };
        expect(touches(66, 0)).toBe(true);
        expect(touches(69, 0)).toBe(false);
        expect(touches(0, 66)).toBe(true);
        expect(touches(0, 69)).toBe(false);
        expect(touches(64, 64)).toBe(corner);
      }
    }
  });
});

describe('the playing field', () => {
  test('keeps the shape of the window, at a size that is fair to play on', () => {
    expect(fieldFor(1280.4, 799.6)).toEqual({ width: 1280, height: 800 });
    expect(fieldFor(412, 839)).toEqual({ width: 480, height: 977 }); // phone
    expect(fieldFor(839, 412)).toEqual({ width: 1303, height: 640 }); // phone held sideways
    expect(fieldFor(3840, 2000)).toEqual({ width: 1600, height: 833 });
    expect(fieldFor(9000, 10)).toEqual({ width: 1600, height: 640 });
  });

  test('is checked by the rules of the run', () => {
    for (const [width, height] of [[412, 839], [1920, 950], [3840, 2000], [9000, 10], [0.5, 3000]]) {
      const field = fieldFor(width, height);
      expect(isField(field.width, field.height, RULES_VERSION)).toBe(true);
    }
    for (const [width, height] of [[480.5, 839], [412, 839], [9000, 800], ['480', 839], [NaN, 640]]) expect(isField(width, height, RULES_VERSION)).toBe(false);
    expect(isField(412, 839, 1)).toBe(true);
  });

  test('has more on it when it is wider', () => {
    const things = (width: number, rules: number) => {
      let count = 0;
      for (let seed = 0; seed < 20; seed += 1) {
        const sim = new Simulation({ ...SETUP, seed, width, rules, fuelLevel: 5, shieldLevel: 5 });
        for (let tick = 0; tick < 1200 && !sim.over; tick += 1) sim.step(0);
        count += sim.entities.length;
      }
      return count;
    };
    expect(things(1600, RULES_VERSION)).toBeGreaterThan(things(480, RULES_VERSION) * 1.7);
    expect(things(1600, 1)).toBeLessThan(things(480, 1) * 1.3);
  });
});