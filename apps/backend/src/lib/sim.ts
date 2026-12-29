/**
 * The rules of the game, without any drawing or sound.
 *
 * The browser runs this to play, and the server runs it again to check a finished
 * run: same setup and same steering give exactly the same result. For that to hold,
 * this file may only use plain arithmetic, Math.floor/min/max/sqrt/imul and its own
 * random numbers. No Math.random, no clock, no Math.sin.
 *
 * Two identical copies exist, because Render builds the backend folder alone:
 * packages/shared/src/sim.ts and apps/backend/src/lib/sim.ts. A test compares them.
 */

/** Raise this with every change that alters the outcome of a run. */
export const RULES_VERSION = 2;
/**
 * Runs by these older rules still count, so an update costs nobody a run.
 * Version 1 put the same few things on a field of any width, and the field was exactly the window.
 */
export const OLDEST_RULES = 1;

export const TICKS_PER_SECOND = 60;
export const TICK_MS = 1000 / TICKS_PER_SECOND;
/** A run ends after an hour at the latest. */
export const MAX_TICKS = 60 * 60 * TICKS_PER_SECOND;
export const MAX_STEERING_LENGTH = 200_000;

/** -1 is left, 1 is right. */
export type Direction = -1 | 0 | 1;

export type PowerUpKind = 'Shield' | 'Magnet' | 'Double Score' | 'Slow Motion';
export type HazardKind = 'Asteroid' | 'Mine' | 'Debris';
export type EntityKind = HazardKind | 'Cargo' | 'Data cache' | 'Fuel' | PowerUpKind;

export const POWER_UP_SECONDS: Record<PowerUpKind, number> = {
  Shield: 9,
  Magnet: 8,
  'Double Score': 8.5,
  'Slow Motion': 5.5,
};
const POWER_UP_KINDS = Object.keys(POWER_UP_SECONDS) as PowerUpKind[];

export interface RunSetup {
  /** The version of the rules, from OLDEST_RULES to RULES_VERSION. */
  rules: number;
  seed: number;
  /** Size of the playing field in pixels. It stays the same for the whole run. */
  width: number;
  height: number;
  shieldLevel: number;
  fuelLevel: number;
  /** The Aureate Hauler skin steers a little faster. */
  gold: boolean;
  speedScale: number;
  spawnScale: number;
}

export interface Entity {
  kind: EntityKind;
  x: number;
  y: number;
  /** Position one tick ago, so the picture can move smoothly between two ticks. */
  lastX: number;
  lastY: number;
  /** Width and height of the picture. */
  size: number;
  /** Half the width of the hitbox, or the radius if it is round. */
  reach: number;
  round: boolean;
  speed: number;
  drift: number;
  spin: number;
  bornAt: number;
  /** A mine that has noticed the ship. */
  armed: boolean;
}

/** What happened in the last tick, for sounds and effects. */
export type SimEvent =
  | { type: 'cargo'; big: boolean; double: boolean }
  | { type: 'fuel' }
  | { type: 'power-up'; kind: PowerUpKind }
  | { type: 'shielded' }
  | { type: 'hit'; kind: HazardKind };

export const SHIP_SIZE = 102;
export const SHIP_MARGIN = 100;
const SHIP_REACH = (SHIP_SIZE * 0.7) / 2;
const ITEM_SIZE = 82;

/** Every screen gets a field of similar size, and the picture is scaled to the window. */
const FIELD = { minWidth: 480, maxWidth: 1600, minHeight: 640, maxHeight: 1200 };
const OLD_FIELD = { minWidth: 200, maxWidth: 2560, minHeight: 200, maxHeight: 1600 };
/** Up to this width things appear at the normal rate. A wider field gets more, or it would be nearly empty. */
const NORMAL_WIDTH = 640;

const INVULNERABLE_MS = 1000;
const KNOCKBACK_MS = 260;
const MAGNET_RANGE = 210;
const FUEL_PER_TANK = 30;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The playing field for a window of this size, with the same proportions if possible. */
export function fieldFor(width: number, height: number): { width: number; height: number } {
  const enlarge = Math.max(1, FIELD.minWidth / width, FIELD.minHeight / height);
  const scale = Math.min(enlarge, FIELD.maxWidth / width, FIELD.maxHeight / height);
  return {
    width: Math.round(clamp(width * scale, FIELD.minWidth, FIELD.maxWidth)),
    height: Math.round(clamp(height * scale, FIELD.minHeight, FIELD.maxHeight)),
  };
}

export function isField(width: unknown, height: unknown, rules: number): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false;
  const { minWidth, maxWidth, minHeight, maxHeight } = rules === 1 ? OLD_FIELD : FIELD;
  return clamp(width as number, minWidth, maxWidth) === width && clamp(height as number, minHeight, maxHeight) === height;
}

export const isHazard = (kind: EntityKind): kind is HazardKind => kind === 'Asteroid' || kind === 'Mine' || kind === 'Debris';

export class Simulation {
  readonly setup: RunSetup;
  readonly maxHealth: number;
  readonly maxFuel: number;
  readonly shipY: number;

  tick = 0;
  shipX: number;
  lastShipX: number;
  direction: Direction = 0;
  health: number;
  fuel: number;
  coins = 0;
  cargo = 0;
  distance = 0;
  baseSpeed = 300;
  invulnerableUntil = 0;
  entities: Entity[] = [];
  /** End of each running power-up, on the clock of this run. */
  powerUpEnds = new Map<PowerUpKind, number>();
  events: SimEvent[] = [];
  /** Why the run ended, or null while it goes on. */
  failure: string | null = null;

  private randomState: number;
  private readonly spawnRate: number;
  private spawnTimer = 0;
  private extraSpawnAt = Infinity;
  private push = { speed: 0, until: 0 };

  constructor(setup: RunSetup) {
    this.setup = setup;
    this.randomState = setup.seed | 0;
    this.spawnRate = setup.spawnScale * (setup.rules === 1 ? 1 : clamp(setup.width / NORMAL_WIDTH, 1, 2.2));
    this.maxHealth = setup.shieldLevel * 100;
    this.maxFuel = setup.fuelLevel * 100;
    this.health = this.maxHealth;
    this.fuel = this.maxFuel;
    this.shipX = setup.width / 2;
    this.lastShipX = this.shipX;
    this.shipY = setup.height - SHIP_MARGIN;
  }

  get over(): boolean {
    return this.failure !== null;
  }

  /** Time played. It stands still during a pause, because no ticks run then. */
  get elapsedMs(): number {
    return (this.tick * 1000) / TICKS_PER_SECOND;
  }

  /** How fast things fall right now, in pixels per second. */
  get worldSpeed(): number {
    return this.powerUpEnds.has('Slow Motion') ? this.baseSpeed * 0.58 : this.baseSpeed;
  }

  totals(): { distance: number; coins: number; cargoCollected: number; timeSurvived: number } {
    return {
      distance: Math.floor(this.distance),
      coins: this.coins,
      cargoCollected: this.cargo,
      timeSurvived: Math.floor(this.tick / TICKS_PER_SECOND),
    };
  }

  /** Moves the run on by 1/60 of a second. */
  step(direction: Direction): void {
    if (this.over) return;
    this.events.length = 0;
    this.tick += 1;
    const now = this.elapsedMs;

    const ramp = ((now / 1000) * 6.5 + this.distance * 0.22) * this.setup.speedScale;
    this.baseSpeed = 300 + Math.min(500, ramp);
    for (const [kind, end] of this.powerUpEnds) if (end <= now) this.powerUpEnds.delete(kind);

    this.moveShip(direction, now);
    this.moveEntities();
    this.meetEntities(now);
    if (this.over) return;

    this.spawn(now);
    // 30 metres per second at the start, 80 at most.
    this.distance += (this.baseSpeed * TICK_MS) / 10_000;
    if (this.tick % TICKS_PER_SECOND === 0) this.drainFuel(2 + Math.min(3, now / 60_000), 'REASON: FUEL DEPLETED');
    if (this.tick >= MAX_TICKS) this.failure ??= 'REASON: END OF SHIFT';
  }

  private moveShip(direction: Direction, now: number): void {
    this.direction = direction;
    this.lastShipX = this.shipX;
    const speed = direction * (this.setup.gold ? 454 : 420) + (now < this.push.until ? this.push.speed : 0);
    this.shipX = clamp(this.shipX + (speed * TICK_MS) / 1000, SHIP_REACH, this.setup.width - SHIP_REACH);
  }

  private moveEntities(): void {
    const seconds = TICK_MS / 1000;
    const step = this.worldSpeed * seconds;
    const magnet = this.powerUpEnds.has('Magnet');
    let kept = 0;
    for (const entity of this.entities) {
      entity.lastX = entity.x;
      entity.lastY = entity.y;
      entity.y += step * entity.speed;
      entity.x += entity.drift * seconds;
      if (entity.y > this.setup.height + 70 || entity.x < -80 || entity.x > this.setup.width + 80) continue;
      if (magnet && !isHazard(entity.kind)) this.pull(entity);
      this.entities[kept] = entity;
      kept += 1;
    }
    this.entities.length = kept;
  }

  private pull(entity: Entity): void {
    const distance = this.distanceTo(entity);
    if (distance > MAGNET_RANGE) return;
    const pull = Math.min(1, (1 - distance / MAGNET_RANGE) * TICK_MS * 0.012);
    entity.x += (this.shipX - entity.x) * pull;
    entity.y += (this.shipY - entity.y) * pull;
  }

  private distanceTo(entity: Entity): number {
    const dx = entity.x - this.shipX;
    const dy = entity.y - this.shipY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  private touches(entity: Entity): boolean {
    const dx = Math.abs(entity.x - this.shipX);
    const dy = Math.abs(entity.y - this.shipY);
    if (!entity.round) return dx < SHIP_REACH + entity.reach && dy < SHIP_REACH + entity.reach;
    const gapX = Math.max(0, dx - SHIP_REACH);
    const gapY = Math.max(0, dy - SHIP_REACH);
    return gapX * gapX + gapY * gapY < entity.reach * entity.reach;
  }

  private meetEntities(now: number): void {
    let kept = 0;
    for (const entity of this.entities) {
      if (entity.kind === 'Mine') entity.armed = this.distanceTo(entity) < 150;
      const gone = !this.over && this.touches(entity) && this.meet(entity, now);
      if (gone) continue;
      this.entities[kept] = entity;
      kept += 1;
    }
    this.entities.length = kept;
  }

  /** The ship touches something. True if that thing is used up. */
  private meet({ kind }: Entity, now: number): boolean {
    if (isHazard(kind)) return this.hit(kind, now);

    if (kind === 'Fuel') {
      this.fuel = Math.min(this.maxFuel, this.fuel + FUEL_PER_TANK);
      this.events.push({ type: 'fuel' });
    } else if (kind === 'Cargo' || kind === 'Data cache') {
      const big = kind === 'Data cache';
      const double = this.powerUpEnds.has('Double Score');
      this.coins += (big ? 30 : 10) * (double ? 2 : 1);
      this.cargo += big ? 3 : 1;
      this.events.push({ type: 'cargo', big, double });
    } else {
      this.powerUpEnds.set(kind, now + POWER_UP_SECONDS[kind] * 1000);
      this.events.push({ type: 'power-up', kind });
    }
    return true;
  }

  private hit(kind: HazardKind, now: number): boolean {
    if (this.powerUpEnds.has('Shield')) {
      this.events.push({ type: 'shielded' });
      return true;
    }
    if (now < this.invulnerableUntil) return false;

    if (kind === 'Mine') {
      this.drainFuel(50, 'REASON: CATASTROPHIC DETONATION');
    } else if (kind === 'Debris') {
      this.drainFuel(12, 'REASON: DEBRIS COLLISION');
      this.push = { speed: this.random() > 0.5 ? 400 : -400, until: now + KNOCKBACK_MS };
    } else {
      this.health = Math.max(0, this.health - 25);
      if (this.health === 0) this.failure = 'REASON: HULL COMPROMISED';
    }
    this.invulnerableUntil = now + INVULNERABLE_MS;
    this.events.push({ type: 'hit', kind });
    return true;
  }

  private drainFuel(amount: number, reason: string): void {
    this.fuel = Math.max(0, this.fuel - amount);
    if (this.fuel === 0) this.failure ??= reason;
  }

  private spawn(now: number): void {
    if (now >= this.extraSpawnAt) {
      this.extraSpawnAt = Infinity;
      this.spawnHazard(this.between(50, this.setup.width - 50), now / 1000);
    }

    const seconds = now / 1000;
    this.spawnTimer += TICK_MS;
    if (this.spawnTimer <= Math.max(380, 1080 - seconds * 9 - this.distance * 0.15) / this.spawnRate) return;
    this.spawnTimer = 0;

    const x = this.between(50, this.setup.width - 50);
    const hazardChance = clamp(0.48 + seconds / 260, 0.48, 0.72);
    const roll = this.random();
    if (roll < hazardChance) this.spawnHazard(x, seconds);
    else if (roll < hazardChance + 0.2) this.spawnCargo(x);
    else if (roll < hazardChance + 0.33) this.add('Fuel', x, ITEM_SIZE, 0.4, { spin: 35 });
    else this.add(POWER_UP_KINDS[this.between(0, POWER_UP_KINDS.length - 1)], x, ITEM_SIZE, 0.4, { round: true, spin: 80 });

    if (this.random() < clamp((seconds - 20) / 140, 0, 0.35)) this.extraSpawnAt = now + 130;
  }

  private spawnHazard(x: number, seconds: number): void {
    const roll = this.random();
    if (seconds > 22 && roll < 0.24) {
      this.add('Mine', x, ITEM_SIZE, 0.325, { speed: 0.86, drift: this.between(-25, 25), spin: this.between(-70, 70) });
    } else if (seconds > 14 && roll < 0.48) {
      this.add('Debris', x, ITEM_SIZE, 0.325, { speed: 1.25, drift: this.between(-55, 55), spin: this.between(120, 240) });
    } else {
      const speed = 0.92 + this.random() * 0.16;
      this.add('Asteroid', x, this.between(92, 154), 0.325, { speed, drift: this.between(-18, 18), spin: this.between(-45, 45) });
    }
  }

  private spawnCargo(x: number): void {
    if (this.random() < 0.32) this.add('Data cache', x, ITEM_SIZE, 0.4, { round: true, spin: 20 });
    else this.add('Cargo', x, ITEM_SIZE, 0.5, { spin: 45 });
  }

  /** `reach` is the half width of the hitbox as a share of the picture. */
  private add(kind: EntityKind, x: number, size: number, reach: number, more: Partial<Entity>): void {
    this.entities.push({
      kind, x, y: -50, lastX: x, lastY: -50, size, reach: size * reach,
      round: false, speed: 1, drift: 0, spin: 0, armed: false, bornAt: this.elapsedMs, ...more,
    });
  }

  /** mulberry32: small, fast, and the same numbers in every browser and in Node. */
  private random(): number {
    this.randomState = (this.randomState + 0x6d2b79f5) | 0;
    let t = Math.imul(this.randomState ^ (this.randomState >>> 15), 1 | this.randomState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** A whole number from min to max, both included. */
  private between(min: number, max: number): number {
    return Math.floor(this.random() * (max - min + 1)) + min;
  }
}

const SYMBOLS: Record<string, Direction> = { '<': -1, '|': 0, '>': 1 };
const symbolOf = (direction: Direction) => (direction < 0 ? '<' : direction > 0 ? '>' : '|');

/**
 * Writes down the steering of a run as text. "1e<3>" means: after 50 ticks (1e in
 * base 36) steer left, and 3 ticks later steer right.
 */
export class SteeringLog {
  private text = '';
  private direction: Direction = 0;
  private ticksSinceChange = 0;

  /** Call this once for every tick. */
  add(direction: Direction): void {
    if (direction !== this.direction) {
      this.text += this.ticksSinceChange.toString(36) + symbolOf(direction);
      this.direction = direction;
      this.ticksSinceChange = 0;
    }
    this.ticksSinceChange += 1;
  }

  toString(): string {
    return this.text;
  }
}

/** Plays a run again. Returns null unless the steering is valid and the run ends exactly after `ticks`. */
export function replayRun(setup: RunSetup, steering: string, ticks: number): Simulation | null {
  if (steering.length > MAX_STEERING_LENGTH || !/^(?:[0-9a-z]{1,4}[<|>])*$/.test(steering)) return null;

  const changes: string[] = steering.match(/[0-9a-z]+[<|>]/g) ?? [];
  const sim = new Simulation(setup);
  let direction: Direction = 0;
  let next = 0;
  let changeAt = changes.length > 0 ? parseInt(changes[0], 36) : Infinity;
  while (!sim.over && sim.tick < ticks) {
    while (sim.tick === changeAt) {
      direction = SYMBOLS[changes[next].slice(-1)];
      next += 1;
      changeAt = next < changes.length ? changeAt + parseInt(changes[next], 36) : Infinity;
    }
    sim.step(direction);
  }
  return sim.over && sim.tick === ticks && next === changes.length ? sim : null;
}
