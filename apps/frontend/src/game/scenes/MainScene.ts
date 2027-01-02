import Phaser from 'phaser';
import { fieldFor, SHIP_MARGIN, SHIP_SIZE, Simulation, SteeringLog, TICK_MS } from 'shared';
import type { Direction, Entity, EntityKind, SimEvent } from 'shared';
import { launch } from '../../lib/launch';
import { wornPaint } from '../../lib/paints';
import { tickets } from '../../lib/tickets';
import type { Flight } from '../../lib/tickets';
import { useStore } from '../../store/useStore';
import type { GameState } from '../../store/useStore';
import { PaintJob } from '../paintJob';
import { POWER_UPS } from '../powerUps';
import { GameSound } from '../sound';
import { ATLAS, SHAPE_SCALE, SKY } from './Preloader';

type Keys = Record<'left' | 'right' | 'a' | 'd', Phaser.Input.Keyboard.Key>;

/** A picture that grows, drifts and fades away. */
interface Effect {
  color: number;
  scale: [from: number, to: number];
  ms: number;
  alpha?: number;
  drift?: [x: number, y: number];
  spin?: number;
  /** Not added as light, but laid over the rest. */
  solid?: boolean;
}

interface BackgroundDot {
  sprite: Phaser.GameObjects.Image;
  depthSpeed: number;
}

const PICTURES: Record<EntityKind, string> = {
  Asteroid: 'asteroid',
  Mine: 'mine',
  Debris: 'debris',
  Cargo: 'cargo',
  'Data cache': 'data-cache',
  Fuel: 'fuel',
  Shield: POWER_UPS.Shield.texture,
  Magnet: POWER_UPS.Magnet.texture,
  'Double Score': POWER_UPS['Double Score'].texture,
  'Slow Motion': POWER_UPS['Slow Motion'].texture,
};

/** The light around what is worth collecting. Whatever has none is dangerous. */
const HALOS: Partial<Record<EntityKind, number>> = {
  Cargo: 0xffd166,
  'Data cache': 0x5de8ff,
  Fuel: 0x00aaff,
  Shield: POWER_UPS.Shield.color,
  Magnet: POWER_UPS.Magnet.color,
  'Double Score': POWER_UPS['Double Score'].color,
  'Slow Motion': POWER_UPS['Slow Motion'].color,
};

/** The rush at the beginning of a run takes this long. Nothing can reach the ship that early. */
const ARRIVAL_MS = 1000;
const SHIP_LIGHT = 0.22;
/** Where the two engines are, seen from the middle of the ship that flies up. */
const ENGINE = { side: SHIP_SIZE * 0.1, back: SHIP_SIZE * 0.33 };
const CALM = window.matchMedia('(prefers-reduced-motion: reduce)');

/** One star for this many square pixels of sky. */
const SKY_PER_STAR = 4500;
const PICKUP_FLASH_MS = 100;
/** A frame longer than this slows the game down instead of jumping ahead. */
const MAX_LAG_MS = 200;
/** How often the counters in the HUD may change. Damage and pickups show at once. */
const HUD_MS = 100;
/** After this time in a run, the music has all its parts. */
const FULL_ENERGY_MS = 90_000;
const GAME_KEYS = 'SPACE,UP,DOWN,LEFT,RIGHT';

const lerp = (from: number, to: number, share: number) => from + (to - from) * share;

/**
 * Draws the game and reads the controls. The rules are in the shared simulation, which
 * moves on in fixed ticks of 1/60 second. The scene records the steering of every tick,
 * so the server can play the same run again.
 */
export class MainScene extends Phaser.Scene {
  ship!: Phaser.GameObjects.Image;
  /** The run in progress. After a crash it stays, with the wreck, until the next screen. */
  sim: Simulation | null = null;
  isPlaying = false;
  isPaused = false;

  private flight!: Flight;
  private log = new SteeringLog();
  /** Time that has passed but is not simulated yet, always less than one tick after an update. */
  private lag = 0;
  private hudAt = 0;
  /** This run's ship came out of the hangar and is in its place. Otherwise it comes up from below. */
  private fromHangar = false;
  /** The hangar still draws the ship, or did so one frame ago. */
  private handingOver = false;

  /** Size of the playing field, and the part of the world the window shows. They differ after a resize during a run. */
  private field = { width: 0, height: 0 };
  private view = { left: 0, top: 0, width: 0, height: 0 };
  private edges: Phaser.GameObjects.Image[] = [];

  private keys?: Keys;
  private background: BackgroundDot[] = [];
  private sky?: Phaser.GameObjects.Image;
  private stars = 0;
  /** One sprite per thing on the field. They are used again instead of being created for each thing. */
  private items: Phaser.GameObjects.Image[] = [];
  private halos: Phaser.GameObjects.Image[] = [];
  private flames: Phaser.GameObjects.Image[] = [];
  private shipLight!: Phaser.GameObjects.Image;
  private paintJob!: PaintJob;
  private effects: Phaser.GameObjects.Image[] = [];
  private labels = new Map<string, Phaser.GameObjects.Text[]>();
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private gameSound = new GameSound();
  private flash = { color: 0, until: 0 };
  /** Frames that are drawn below the hangar at the beginning, so that everything is ready for the first run. */
  private rehearsal = 5;

  constructor() {
    super('MainScene');
  }

  create() {
    this.fitField();
    if (this.textures.exists(SKY)) this.sky = this.add.image(0, 0, SKY).setDepth(-3);
    this.edges = [0, 1].map(() => this.add.image(0, 0, ATLAS, 'dust-streak').setAlpha(0.35).setVisible(false));
    this.createBackground();
    this.shipLight = this.addLight('glow').setDisplaySize(SHIP_SIZE * 2.4, SHIP_SIZE * 2.4).setAlpha(SHIP_LIGHT);
    this.flames = [0, 1].map(() => this.addLight('flame').setOrigin(0.5, 0.1));
    this.ship = this.add.image(0, 0, ATLAS, 'ship');
    this.paintJob = new PaintJob(this);
    this.sparks = this.add.particles(0, 0, ATLAS, {
      frame: 'spark',
      speed: { min: 40, max: 260 },
      lifespan: { min: 260, max: 520 },
      scale: { start: SHAPE_SCALE, end: SHAPE_SCALE * 0.15 },
      alpha: { start: 0.9, end: 0 },
      blendMode: Phaser.BlendModes.ADD,
      emitting: false,
    });

    this.resetShip();
    this.setUpInput();
    // A flash needs a graphics program of its own. Building it now, behind the menu, keeps the first
    // hit in a run from stopping the game for a moment. It lasts until it was really drawn: on a slow
    // device the first picture takes longer than any short flash.
    const { main } = this.cameras;
    main.flash(Infinity, 5, 8, 20);
    this.events.once(Phaser.Scenes.Events.RENDER, () => main.flashEffect.reset());
    this.steadyShake();

    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.game.events.on(Phaser.Core.Events.HIDDEN, this.onHidden, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      this.game.events.off(Phaser.Core.Events.HIDDEN, this.onHidden, this);
      this.gameSound.destroy();
    });
  }

  /** Light lies below the things it belongs to, and all of it is drawn in one go. */
  private addLight(frame: string) {
    return this.add.image(0, 0, ATLAS, frame).setBlendMode(Phaser.BlendModes.ADD).setDepth(-0.5).setVisible(false);
  }

  /** The sky goes by slowly, from the planet of the start upwards into the dark. */
  private moveSky(distance: number) {
    if (!this.sky) return;
    const { left, top, width, height } = this.view;
    this.sky.setScale(Math.max((width * 1.08) / this.sky.width, (height * 1.3) / this.sky.height));
    // It reaches a little beyond every edge, or a hit would shake the end of it into view.
    const beyond = height * 0.05;
    const hidden = this.sky.displayHeight - height - 2 * beyond;
    this.sky.setPosition(left + width / 2, top + height + beyond - this.sky.displayHeight / 2 + hidden * (1 - Math.exp(-distance / 2500)));
  }

  /** Fills the sky, again if the window has changed so much that it would look empty or crowded. */
  private createBackground() {
    const { left, top, width, height } = this.view;
    const stars = Math.round((width * height) / SKY_PER_STAR);
    if (Math.abs(stars - this.stars) <= this.stars / 4) return;
    this.stars = stars;
    const add = (picture: string, count: number, scale: [number, number], alpha: [number, number], speed: [number, number]) => {
      for (let i = 0; i < count; i += 1) {
        const sprite = this.add.image(left + Math.random() * width, top + Math.random() * height, ATLAS, picture);
        sprite.setScale(lerp(...scale, Math.random()) * SHAPE_SCALE).setAlpha(lerp(...alpha, Math.random())).setDepth(-1);
        this.background.push({ sprite, depthSpeed: lerp(...speed, Math.random()) });
      }
    };
    for (const { sprite } of this.background) sprite.destroy();
    this.background = [];
    add('star', stars, [0.25, 1], [0.25, 1], [0.35, 1.4]);
    add('dust-streak', Math.round(stars / 7), [0.5, 1.4], [0.08, 0.28], [1.2, 2.4]);
  }

  private setUpInput() {
    // Two extra pointers, so two thumbs on a phone both register.
    this.input.addPointer(2);

    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    const { LEFT, RIGHT, A, D } = Phaser.Input.Keyboard.KeyCodes;
    this.keys = keyboard.addKeys({ left: LEFT, right: RIGHT, a: A, d: D }, false) as Keys;

    // Phaser swallows the game's keys for the whole page, so only during play. Giving them back with the
    // next frame would be too late: on a slow computer, the name box lost its first space.
    const captureKeys = () => {
      if (useStore.getState().gameState === 'PLAYING') keyboard.addCapture(GAME_KEYS);
      else keyboard.clearCaptures();
    };
    captureKeys();
    this.events.once(Phaser.Scenes.Events.DESTROY, useStore.subscribe((state, previous) => {
      if (state.gameState !== previous.gameState) captureKeys();
    }));

    const handled = new WeakSet<KeyboardEvent>();
    const onPauseKey = (event: KeyboardEvent) => {
      // Phaser reports a key press again if two more follow in the same frame.
      if (handled.has(event)) return;
      handled.add(event);
      const { gameState, togglePause } = useStore.getState();
      const inRun = gameState === 'PLAYING' || gameState === 'PAUSED';
      // Typing in a dialog is not a command.
      if (!inRun || document.querySelector('[aria-modal="true"]')) return;
      // On the pause screen, Space on a focused button should press that button.
      if (gameState === 'PAUSED' && !event.repeat && event.target instanceof HTMLButtonElement) return;
      // Otherwise it must not also press the button that was clicked last.
      if (event.key === ' ') event.preventDefault();
      // Holding the key down must not flicker.
      if (!event.repeat) togglePause();
    };
    keyboard.on('keydown-P', onPauseKey);
    keyboard.on('keydown-SPACE', onPauseKey);
  }

  /** Makes a playing field for this window. Only possible between two runs. */
  private fitField() {
    // The canvas can have more pixels than the window, and scale.zoom is the difference.
    const { width, height, zoom } = this.scale;
    this.field = fieldFor(width * zoom, height * zoom);
    this.fitCamera();
  }

  /** Shows the whole playing field, also if the window has changed since the run started. */
  private fitCamera() {
    const { width, height } = this.scale;
    const zoom = Math.min(width / this.field.width, height / this.field.height);
    this.cameras.main.setZoom(zoom).centerOn(this.field.width / 2, this.field.height / 2);
    this.view = {
      width: width / zoom,
      height: height / zoom,
      left: (this.field.width - width / zoom) / 2,
      top: (this.field.height - height / zoom) / 2,
    };
  }

  private onResize() {
    if (this.sim) this.fitCamera();
    else {
      this.fitField();
      this.resetShip();
    }
    this.createBackground();
    this.moveSky(this.sim?.totals().distance ?? 0);
    const { left, top, width, height } = this.view;
    for (const { sprite } of this.background) {
      if (sprite.x < left || sprite.x > left + width || sprite.y > top + height) {
        sprite.setPosition(left + Math.random() * width, top + Math.random() * height);
      }
    }
    // Thin lines show where the ship can fly if there is room beside the field.
    this.edges.forEach((edge, side) => {
      edge.setVisible(left < -1).setPosition(side * this.field.width, this.field.height / 2).setDisplaySize(2, height);
    });
  }

  private onHidden() {
    if (useStore.getState().gameState !== 'PLAYING') return;
    useStore.getState().setGameState('PAUSED');
    if (this.isPlaying) this.pauseWorld();
  }

  startGame() {
    const { user, shieldLevel, fuelLevel, selectedSkinId } = useStore.getState();
    this.clearRun();
    this.flight = tickets.take(user.publicId);
    const { rules, seed, speedScale, spawnScale } = this.flight;
    this.sim = new Simulation({ ...this.field, rules, seed, speedScale, spawnScale, shieldLevel, fuelLevel, gold: selectedSkinId === 'gold' });
    this.log = new SteeringLog();
    this.lag = 0;
    this.hudAt = 0;
    this.fromHangar = launch.shown < 1;
    this.isPlaying = true;
    this.isPaused = false;
    this.gameSound.launch();
    this.gameSound.nextMusic();
  }

  update(time: number, delta: number) {
    const { gameState, musicEnabled } = useStore.getState();

    // The hangar covers the menu, so nothing is drawn below it, except at the very beginning.
    this.scene.setVisible(['PLAYING', 'PAUSED', 'GAME_OVER'].includes(gameState) || this.rehearsal > 0);
    if (this.rehearsal > 0) this.rehearsal -= 1;
    if (gameState === 'PLAYING' && !this.isPlaying) this.startGame();
    if (!this.isPlaying || !this.sim) {
      if (gameState === 'GAME_OVER') return;
      if (this.sim) this.clearRun();
      this.paintSkin();
      return;
    }
    if (gameState === 'PAUSED') {
      this.pauseWorld();
      this.takeOver();
      return;
    }
    if (gameState !== 'PLAYING') {
      this.abortRun();
      return;
    }
    if (this.isPaused) this.resumeWorld();

    if (musicEnabled) this.gameSound.playMusic(Math.min(1, this.sim.elapsedMs / FULL_ENERGY_MS));
    else this.gameSound.stopMusic();

    this.lag = Math.min(this.lag + delta, MAX_LAG_MS);
    const direction = this.steer();
    while (this.lag >= TICK_MS && !this.sim.over) {
      this.lag -= TICK_MS;
      this.advance(direction);
    }
    this.scrollBackground(time, delta, this.sim.worldSpeed * (1 + 7 * this.arrival(this.sim) ** 2));
    this.draw(this.sim, this.lag / TICK_MS);
    this.takeOver();
    this.showStatus(this.sim, time);
    if (this.sim.over) this.gameOver(this.sim);
  }

  /** What the player is steering right now. */
  steer(): Direction {
    let left = this.keys?.left.isDown || this.keys?.a.isDown;
    let right = this.keys?.right.isDown || this.keys?.d.isDown;
    for (const pointer of this.input.manager.pointers) {
      if (!pointer.isDown) continue;
      if (pointer.x < this.scale.width / 2) left = true;
      else right = true;
    }
    return left ? -1 : right ? 1 : 0;
  }

  /** Plays one tick. Every tick must go through here, or the server cannot repeat the run. */
  advance(direction: Direction) {
    if (!this.sim) return;
    this.log.add(direction);
    this.sim.step(direction);
    for (const event of this.sim.events) this.react(event);
  }

  private scrollBackground(time: number, delta: number, worldSpeed: number) {
    const { left, top, width, height } = this.view;
    const step = (worldSpeed * delta) / 1000;
    for (const { sprite, depthSpeed } of this.background) {
      sprite.y += step * depthSpeed;
      if (sprite.y > top + height + 25) {
        sprite.y = top - 30;
        sprite.x = left + Math.random() * width;
      }
    }
    // A slow shimmer on part of the stars is enough to keep the sky alive.
    for (let i = Math.floor(time / 16) % 8; i < this.stars; i += 8) {
      const { sprite } = this.background[i];
      sprite.alpha = 0.6 + 0.4 * Math.sin((time + sprite.x * 40) / 600);
    }
  }

  /** 1 at the start of a run, 0 once the ship is in its place. */
  private arrival(sim: Simulation): number {
    return CALM.matches ? 0 : Math.max(0, 1 - (sim.elapsedMs + this.lag) / ARRIVAL_MS);
  }

  /** Tells the hangar where its ship has to go, and hides this one until it is there. Also in a pause, because the launch goes on then. */
  private takeOver() {
    const scale = this.cameras.main.zoom * this.scale.zoom;
    launch.x = (this.ship.x - this.view.left) * scale;
    launch.y = (this.ship.y - this.view.top) * scale;
    launch.size = SHIP_SIZE * scale;
    if (launch.shown < 1) {
      this.fromHangar = true;
      this.handingOver = true;
    } else if (this.handingOver) this.handingOver = false;
    else return;
    for (const part of [this.ship, ...this.flames]) part.setAlpha(launch.shown);
    if (launch.shown < 1) this.paintJob.hide();
    this.shipLight.setAlpha(SHIP_LIGHT * launch.shown);
  }

  /** Draws the field between the last two ticks, so it moves smoothly on every kind of screen. */
  private draw(sim: Simulation, share: number) {
    const arrival = this.arrival(sim);
    // Without the hangar, the ship shoots up from below, a little past its place, and falls back into it.
    const below = this.fromHangar ? 0 : 260 * (2.7 * arrival ** 3 - 1.7 * arrival ** 2);
    this.ship.setPosition(lerp(sim.lastShipX, sim.shipX, share), sim.shipY + below).setAngle(-90 + sim.direction * 6);
    this.paintShip(sim);
    this.drawEngines(sim, arrival);
    const paint = wornPaint(useStore.getState().user);
    if (paint) this.paintJob.draw(this.ship, paint, sim.elapsedMs, this.ship.y + ENGINE.back, !CALM.matches);
    this.moveSky(sim.totals().distance);

    const { entities } = sim;
    while (this.items.length < entities.length) {
      this.halos.push(this.addLight('glow'));
      this.items.push(this.add.image(0, 0, ATLAS, 'cargo').setVisible(false));
    }
    this.items.forEach((item, index) => {
      const entity = entities[index] as Entity | undefined;
      const halo = this.halos[index];
      const color = entity && HALOS[entity.kind];
      halo.setVisible(color !== undefined);
      if (!entity) {
        item.setVisible(false);
        return;
      }
      this.drawItem(item, entity, sim.elapsedMs, share);
      if (color === undefined) return;
      const size = entity.size * 2.1;
      halo.setPosition(item.x, item.y).setDisplaySize(size, size).setTint(color).setAlpha(0.4 + 0.12 * Math.sin(sim.elapsedMs / 220 + entity.bornAt));
    });
  }

  private drawEngines(sim: Simulation, arrival: number) {
    const color = this.skinColor();
    const lean = (sim.direction * 6 * Math.PI) / 180;
    this.flames.forEach((flame, index) => {
      const side = index ? ENGINE.side : -ENGINE.side;
      const flicker = 0.85 + 0.15 * Math.sin(sim.elapsedMs / 23 + index * 2);
      flame.setVisible(true).setTint(color).setAngle(sim.direction * 6).setAlpha(this.ship.alpha);
      flame.setPosition(this.ship.x + side * Math.cos(lean) - ENGINE.back * Math.sin(lean), this.ship.y + side * Math.sin(lean) + ENGINE.back * Math.cos(lean));
      flame.setScale(SHAPE_SCALE * (1.15 + arrival), SHAPE_SCALE * flicker * (0.9 + 3 * arrival));
    });
    this.shipLight.setVisible(true).setTint(color).setPosition(this.ship.x, this.ship.y + 10);
  }

  private drawItem(item: Phaser.GameObjects.Image, entity: Entity, now: number, share: number) {
    const picture = PICTURES[entity.kind];
    if (item.frame.name !== picture) item.setFrame(picture);
    item.setVisible(true).setDisplaySize(entity.size, entity.size);
    item.setPosition(lerp(entity.lastX, entity.x, share), lerp(entity.lastY, entity.y, share));
    item.setAngle((entity.spin * (now - entity.bornAt + share * TICK_MS)) / 1000);
    if (entity.armed) item.setTint(0xff005a);
    else item.clearTint();
  }

  /** Works out the ship's colour and blinking from the current state, most important first. */
  private paintShip(sim: Simulation) {
    const now = sim.elapsedMs;
    const hurt = now < sim.invulnerableUntil;
    this.ship.setAlpha(hurt && Math.floor((sim.invulnerableUntil - now) / 100) % 2 === 1 ? 0.3 : 1);

    const signal = sim.powerUpEnds.has('Shield') ? POWER_UPS.Shield.color : hurt ? 0xff3366 : now < this.flash.until ? this.flash.color : null;
    if (signal === null) this.paintSkin();
    else this.ship.setTint(signal);
  }

  private paintSkin() {
    const { selectedSkinId, user } = useStore.getState();
    const paint = wornPaint(user);
    const picture = paint ? 'ship-bare' : 'ship';
    if (this.ship.frame.name !== picture) this.ship.setFrame(picture);
    this.ship.clearTint();
    if (paint) this.paintJob.coat(this.ship, paint, CALM.matches ? 0 : this.sim?.elapsedMs ?? 0);
    else if (selectedSkinId !== 'standard') this.ship.setTint(this.skinColor());
  }

  private skinColor(): number {
    const { shipSkins, selectedSkinId, user } = useStore.getState();
    return parseInt((wornPaint(user)?.glow ?? shipSkins.find(({ id }) => id === selectedSkinId)?.color ?? '#00ffcc').slice(1), 16);
  }

  private showStatus(sim: Simulation, time: number) {
    const { health, fuel, coinsCollected } = useStore.getState();
    if (time < this.hudAt && health === sim.health && fuel === sim.fuel && coinsCollected === sim.coins) return;
    this.hudAt = time + HUD_MS;

    let activePowerUp: GameState['activePowerUp'] = null;
    let longestMs = 0;
    for (const [type, end] of sim.powerUpEnds) {
      const remaining = end - sim.elapsedMs;
      if (remaining <= longestMs) continue;
      longestMs = remaining;
      activePowerUp = { type, secondsLeft: Math.ceil(remaining / 1000) };
    }
    const { distance, timeSurvived, coins, cargoCollected } = sim.totals();
    useStore.getState().showStatus({
      distance, timeSurvived, coinsCollected: coins, cargoCollected, health: sim.health, fuel: sim.fuel, activePowerUp,
    });
  }

  /** Sound and effects for what happened in a tick. */
  private react(event: SimEvent) {
    const sim = this.sim!;
    const { shipX: x, shipY: y } = sim;
    switch (event.type) {
      case 'cargo': {
        const color = event.double ? POWER_UPS['Double Score'].color : 0xff00ff;
        const label = event.big ? 'DATA CACHE +30' : 'CARGO +10';
        this.showBurst(x, y - 20, color, 12);
        this.showFloatingText(event.double ? `${label} x2` : label, x, y - 45, color);
        this.gameSound.tone(event.double ? 880 : 587.3, 0.22, 0.26);
        this.flash = { color: event.double ? color : 0xffff00, until: sim.elapsedMs + PICKUP_FLASH_MS };
        break;
      }
      case 'fuel':
        this.showBurst(x, y - 20, 0x00aaff, 14);
        this.showFloatingText('FUEL +30', x, y - 45, 0x00aaff);
        this.gameSound.tone(440, 0.3, 0.28);
        this.flash = { color: 0x00aaff, until: sim.elapsedMs + PICKUP_FLASH_MS };
        break;
      case 'power-up': {
        const { color } = POWER_UPS[event.kind];
        this.showBurst(x, y - 20, color, 18);
        this.showFloatingText(event.kind.toUpperCase(), x, y - 50, color);
        this.gameSound.tone(event.kind === 'Slow Motion' ? 293.7 : 740, 0.4, 0.26);
        break;
      }
      case 'shielded':
        this.showBurst(x, y, POWER_UPS.Shield.color, 12);
        this.showFloatingText('SHIELD', x, y - 42, POWER_UPS.Shield.color);
        this.gameSound.tone(220, 0.25, 0.32);
        break;
      case 'hit':
        if (sim.over) break; // gameOver() plays the explosion
        this.shakeWorld(180, event.kind === 'Mine' ? 0.03 : 0.02, 120);
        this.explode(x, y - 30, event.kind === 'Mine' ? 0xff3b30 : 0xff7a2f, 0.55);
        this.showFloatingText(event.kind.toUpperCase(), x, y - 40, 0xff3366);
        this.gameSound.boom(0);
    }
  }

  private gameOver(sim: Simulation) {
    this.isPlaying = false;
    this.isPaused = false;
    this.gameSound.stopMusic();

    const { width, height, rules, seed, shieldLevel, fuelLevel, gold } = sim.setup;
    useStore.getState().finishRun({
      totals: sim.totals(),
      failure: sim.failure ?? '',
      counts: this.flight.counts,
      record: {
        runId: this.flight.id, rules, seed, width, height, shieldLevel, fuelLevel, gold,
        ticks: sim.tick, steering: this.log.toString(),
      },
    });

    this.shakeWorld(300, 0.04, 200);
    this.hideLights();
    this.explode(sim.shipX, sim.shipY, 0xff7a2f, 1.7);
    this.gameSound.boom(1);
    this.ship.setTint(0xff0000).setAlpha(1);
    this.tweens.add({ targets: this.ship, alpha: 0, scale: this.ship.scale * 1.25, duration: 260, ease: 'Quad.easeOut' });
  }

  private abortRun() {
    this.isPlaying = false;
    this.gameSound.stopMusic();
    this.clearRun();
  }

  /** Removes the last run from the screen, with whatever it left behind. */
  private clearRun() {
    this.sim = null;
    this.isPaused = false;
    this.flash.until = 0;
    this.tweens.resumeAll();
    this.sparks.resume();
    for (const item of this.items) item.setVisible(false);
    this.hideLights();
    this.tweens.killTweensOf(this.effects);
    for (const effect of this.effects) effect.setVisible(false);
    this.onResize();
  }

  private pauseWorld() {
    if (this.isPaused) return;
    this.isPaused = true;
    this.tweens.pauseAll();
    this.sparks.pause();
    this.gameSound.stopMusic();
  }

  private resumeWorld() {
    this.isPaused = false;
    this.tweens.resumeAll();
    this.sparks.resume();
  }

  private resetShip() {
    this.tweens.killTweensOf(this.ship);
    this.ship.setPosition(this.field.width / 2, this.field.height - SHIP_MARGIN);
    this.ship.setAngle(-90).setAlpha(1).setDisplaySize(SHIP_SIZE, SHIP_SIZE);
    this.paintSkin();
  }

  private hideLights() {
    for (const light of [...this.flames, ...this.halos, this.shipLight]) light.setVisible(false);
    this.paintJob.hide();
  }

  /** Phaser shakes the world to a new place in every picture, six times as often on a screen with 360 Hz. Here each place stays for one tick. */
  private steadyShake() {
    const { shakeEffect } = this.cameras.main;
    const shake = shakeEffect.update.bind(shakeEffect);
    let waited = 0;
    shakeEffect.update = (time, delta) => {
      waited += delta;
      // A little less than a tick, because the pictures of a 60 Hz screen do not come exactly on time.
      if (waited < TICK_MS * 0.9) return;
      shake(time, waited);
      waited = 0;
    };
  }

  private shakeWorld(shakeMs: number, strength: number, flashMs: number) {
    if (CALM.matches) return;
    this.cameras.main.shake(shakeMs, strength);
    // A red veil. More would hide what has just happened.
    this.cameras.main.flashEffect.alpha = 0.3;
    this.cameras.main.flash(flashMs, 255, 30, 80);
  }

  /** A white core, a ball of fire, a ring that runs outwards, and smoke and pieces that stay a little longer. */
  private explode(x: number, y: number, color: number, size: number) {
    for (let i = 0; i < 5; i += 1) {
      const [dx, dy] = [(Math.random() - 0.5) * 90 * size, (Math.random() - 0.5) * 90 * size];
      this.showEffect('glow', x + dx / 2, y + dy / 2, { color: 0x39404d, scale: [0.5 * size, 1.5 * size], ms: 900 + Math.random() * 500, alpha: 0.55, drift: [dx, dy + 50], solid: true });
    }
    this.showEffect('glow', x, y, { color, scale: [0.5 * size, 2.6 * size], ms: 520 });
    this.showEffect('glow', x, y, { color: 0xffffff, scale: [0.3 * size, 1.5 * size], ms: 240 });
    this.showEffect('ring', x, y, { color, scale: [0.1 * size, 1.9 * size], ms: 560, alpha: 0.9 });
    const pieces = Math.round(8 + 6 * size);
    for (let i = 0; i < pieces; i += 1) {
      const angle = ((i + Math.random()) / pieces) * Math.PI * 2;
      const far = (90 + Math.random() * 190) * size;
      this.showEffect('shard', x, y, {
        color: i % 3 ? 0x9aa7b8 : color, scale: [(0.25 + Math.random() * 0.4) * size, 0.05], ms: 600 + Math.random() * 600,
        drift: [Math.cos(angle) * far, Math.sin(angle) * far], spin: (Math.random() - 0.5) * 900, solid: true,
      });
    }
    this.showBurst(x, y, color, Math.round(30 * size));
  }

  private showEffect(frame: string, x: number, y: number, { color, scale: [from, to], ms, alpha = 1, drift = [0, 0], spin = 0, solid = false }: Effect) {
    let effect = this.effects.find((item) => !item.visible);
    if (!effect) {
      effect = this.add.image(0, 0, ATLAS, frame).setDepth(10);
      this.effects.push(effect);
    }
    const shown = effect.setFrame(frame).setBlendMode(solid ? Phaser.BlendModes.NORMAL : Phaser.BlendModes.ADD);
    shown.setPosition(x, y).setScale(from).setAngle(0).setAlpha(alpha).setTint(color).setVisible(true);
    this.tweens.add({
      targets: shown, x: x + drift[0], y: y + drift[1], scale: to, alpha: 0, angle: spin,
      duration: ms, ease: 'Cubic.easeOut', onComplete: () => shown.setVisible(false),
    });
  }

  private showBurst(x: number, y: number, color: number, count: number) {
    this.sparks.setParticleTint(color);
    this.sparks.explode(count, x, y);
  }

  /** The dozen texts of the game are drawn once each and then kept. */
  private showFloatingText(text: string, x: number, y: number, color: number) {
    const known = this.labels.get(text) ?? [];
    let label = known.find((item) => !item.visible);
    if (!label) {
      label = this.add.text(0, 0, text, {
        color: `#${color.toString(16).padStart(6, '0')}`,
        fontFamily: 'Orbitron, Arial, sans-serif',
        fontSize: '16px',
        fontStyle: 'bold',
        stroke: '#020408',
        strokeThickness: 4,
        resolution: Math.max(1, this.cameras.main.zoom),
      });
      label.setOrigin(0.5).setDepth(20);
      this.labels.set(text, [...known, label]);
    }
    const shown = label.setPosition(x, y).setAlpha(1).setVisible(true);
    this.tweens.add({ targets: shown, y: y - 36, alpha: 0, duration: 700, ease: 'Quad.easeOut', onComplete: () => shown.setVisible(false) });
  }
}
