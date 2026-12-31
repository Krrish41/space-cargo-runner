import Phaser from 'phaser';
import { fieldFor, SHIP_MARGIN, SHIP_SIZE, Simulation, SteeringLog, TICK_MS } from 'shared';
import type { Direction, Entity, EntityKind, SimEvent } from 'shared';
import { tickets } from '../../lib/tickets';
import type { Flight } from '../../lib/tickets';
import { useStore } from '../../store/useStore';
import type { GameState } from '../../store/useStore';
import { POWER_UPS } from '../powerUps';
import { GameSound } from '../sound';
import { ATLAS, SHAPE_SCALE } from './Preloader';

type Keys = Record<'left' | 'right' | 'a' | 'd', Phaser.Input.Keyboard.Key>;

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

/** One star for this many square pixels of sky. */
const SKY_PER_STAR = 4500;
const PICKUP_FLASH_MS = 100;
/** A frame longer than this slows the game down instead of jumping ahead. */
const MAX_LAG_MS = 200;
/** How often the counters in the HUD may change. Damage and pickups show at once. */
const HUD_MS = 100;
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

  /** Size of the playing field, and the part of the world the window shows. They differ after a resize during a run. */
  private field = { width: 0, height: 0 };
  private view = { left: 0, top: 0, width: 0, height: 0 };
  private edges: Phaser.GameObjects.Image[] = [];

  private keys?: Keys;
  private background: BackgroundDot[] = [];
  private stars = 0;
  /** One sprite per thing on the field. They are used again instead of being created for each thing. */
  private items: Phaser.GameObjects.Image[] = [];
  private labels = new Map<string, Phaser.GameObjects.Text[]>();
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private gameSound = new GameSound();
  private flash = { color: 0, until: 0 };

  constructor() {
    super('MainScene');
  }

  create() {
    this.fitField();
    this.edges = [0, 1].map(() => this.add.image(0, 0, ATLAS, 'dust-streak').setAlpha(0.35).setVisible(false));
    this.createBackground();
    this.ship = this.add.image(0, 0, ATLAS, 'ship');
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
    // A flash needs a graphics program of its own. Building it now, with a fade from the colour of
    // the sky, keeps the first hit in a run from stopping the game for a moment.
    this.cameras.main.flash(300, 10, 10, 42);

    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.game.events.on(Phaser.Core.Events.HIDDEN, this.onHidden, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      this.game.events.off(Phaser.Core.Events.HIDDEN, this.onHidden, this);
      this.gameSound.destroy();
    });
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
    add('star', stars, [0.45, 1.7], [0.25, 1], [0.35, 1.4]);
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
    this.isPlaying = true;
    this.isPaused = false;
  }

  update(time: number, delta: number) {
    const { gameState, musicEnabled } = useStore.getState();

    if (gameState === 'PLAYING' && !this.isPlaying) this.startGame();
    if (!this.isPlaying || !this.sim) {
      if (gameState === 'GAME_OVER') return;
      if (this.sim) this.clearRun();
      this.paintSkin();
      return;
    }
    if (gameState === 'PAUSED') {
      this.pauseWorld();
      return;
    }
    if (gameState !== 'PLAYING') {
      this.abortRun();
      return;
    }
    if (this.isPaused) this.resumeWorld();

    if (musicEnabled) this.gameSound.startMusic();
    else this.gameSound.stopMusic();

    this.lag = Math.min(this.lag + delta, MAX_LAG_MS);
    const direction = this.steer();
    while (this.lag >= TICK_MS && !this.sim.over) {
      this.lag -= TICK_MS;
      this.advance(direction);
    }
    this.scrollBackground(time, delta, this.sim.worldSpeed);
    this.draw(this.sim, this.lag / TICK_MS);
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

  /** Draws the field between the last two ticks, so it moves smoothly on every kind of screen. */
  private draw(sim: Simulation, share: number) {
    this.ship.setPosition(lerp(sim.lastShipX, sim.shipX, share), sim.shipY).setAngle(-90 + sim.direction * 6);
    this.paintShip(sim);

    const { entities } = sim;
    while (this.items.length < entities.length) this.items.push(this.add.image(0, 0, ATLAS, 'cargo').setVisible(false));
    this.items.forEach((item, index) => {
      const entity = entities[index] as Entity | undefined;
      if (!entity) item.setVisible(false);
      else this.drawItem(item, entity, sim.elapsedMs, share);
    });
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

    if (sim.powerUpEnds.has('Shield')) this.ship.setTint(POWER_UPS.Shield.color);
    else if (hurt) this.ship.setTint(0xff3366);
    else if (now < this.flash.until) this.ship.setTint(this.flash.color);
    else this.paintSkin();
  }

  private paintSkin() {
    const { shipSkins, selectedSkinId } = useStore.getState();
    const skin = shipSkins.find((item) => item.id === selectedSkinId);
    if (!skin || skin.id === 'standard') this.ship.clearTint();
    else this.ship.setTint(Phaser.Display.Color.HexStringToColor(skin.color).color);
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
        this.gameSound.tone(event.double ? 880 : 660, 0.08, 'sine', 0.05);
        this.flash = { color: event.double ? color : 0xffff00, until: sim.elapsedMs + PICKUP_FLASH_MS };
        break;
      }
      case 'fuel':
        this.showBurst(x, y - 20, 0x00aaff, 14);
        this.showFloatingText('FUEL +30', x, y - 45, 0x00aaff);
        this.gameSound.tone(500, 0.1, 'triangle', 0.05);
        this.flash = { color: 0x00aaff, until: sim.elapsedMs + PICKUP_FLASH_MS };
        break;
      case 'power-up': {
        const { color } = POWER_UPS[event.kind];
        this.showBurst(x, y - 20, color, 18);
        this.showFloatingText(event.kind.toUpperCase(), x, y - 50, color);
        this.gameSound.tone(event.kind === 'Slow Motion' ? 320 : 720, 0.12, 'square', 0.045);
        break;
      }
      case 'shielded':
        this.showBurst(x, y, POWER_UPS.Shield.color, 12);
        this.showFloatingText('SHIELD', x, y - 42, POWER_UPS.Shield.color);
        this.gameSound.tone(220, 0.08, 'triangle', 0.05);
        break;
      case 'hit':
        if (sim.over) break; // gameOver() plays the explosion
        this.cameras.main.shake(180, event.kind === 'Mine' ? 0.03 : 0.02);
        this.cameras.main.flash(120, 255, 30, 80);
        this.showBurst(x, y, 0xff3366, 18);
        this.showFloatingText(event.kind.toUpperCase(), x, y - 40, 0xff3366);
        this.gameSound.tone(80, 0.16, 'sawtooth', 0.07);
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

    this.cameras.main.shake(300, 0.04);
    this.cameras.main.flash(200, 255, 30, 80);
    this.showBurst(sim.shipX, sim.shipY, 0xff3366, 40);
    this.gameSound.tone(60, 0.4, 'sawtooth', 0.15);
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
