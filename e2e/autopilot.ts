import { Simulation, SteeringLog } from '../packages/shared/src/sim';
import type { Direction, RunSetup } from '../packages/shared/src/sim';

/** Flies a whole run and writes its steering down, as the game does. */
export function fly(setup: RunSetup, steer: (run: Simulation) => Direction = autopilot) {
  const run = new Simulation(setup);
  const log = new SteeringLog();
  while (!run.over) {
    const direction = steer(run);
    log.add(direction);
    run.step(direction);
  }
  return { totals: run.totals(), ticks: run.tick, steering: log.toString() };
}

/**
 * A simple pilot for the tests: dodges what is about to hit the ship, otherwise flies
 * to the nearest pickup. It must not use anything from outside its own body, because
 * the browser tests send its source code into the page.
 */
export function autopilot(sim: Simulation): Direction {
  const isHazard = (kind: string) => kind === 'Asteroid' || kind === 'Mine' || kind === 'Debris';
  const nearestFirst = [...sim.entities].sort((a, b) => b.y - a.y);

  const threat = nearestFirst.find((entity) =>
    isHazard(entity.kind) && entity.y < sim.shipY + 60 && sim.shipY - entity.y < 330 && Math.abs(entity.x - sim.shipX) < entity.reach + 60);
  if (threat) {
    const away: Direction = threat.x < sim.shipX ? 1 : -1;
    const cornered = away === 1 ? sim.shipX > sim.setup.width - 60 : sim.shipX < 60;
    return cornered ? (-away as Direction) : away;
  }
  const goal = nearestFirst.find((entity) => !isHazard(entity.kind) && entity.y < sim.shipY);
  if (!goal || Math.abs(goal.x - sim.shipX) < 12) return 0;
  return goal.x > sim.shipX ? 1 : -1;
}
