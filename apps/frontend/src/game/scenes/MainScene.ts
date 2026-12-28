import Phaser from 'phaser';
import { useStore } from '../../store/useStore';
import type { PowerUpKind } from '../../store/useStore';
import { GameSound } from '../sound';
import { POWER_UPS } from '../powerUps';

type EntityGroup = Phaser.Physics.Arcade.Group;
type Entity = Phaser.Physics.Arcade.Sprite;
type Keys = Record<'left' | 'right' | 'a' | 'd', Phaser.Input.Keyboard.Key>;

interface BackgroundDot {
  sprite: Phaser.GameObjects.Image;
  depthSpeed: number;
}

// Sprites are 256 px wide files, drawn at these sizes in screen pixels.
const SHIP_SIZE = 102;
const ITEM_SIZE = 82;
const SHIP_MARGIN = 100;

const INVULNERABLE_MS = 1000;
const PICKUP_FLASH_MS = 100;
const KNOCKBACK_MS = 260;
const MAGNET_RANGE = 210;
const GAME_KEYS = 'SPACE,UP,DOWN,LEFT,RIGHT';

export class MainScene extends Phaser.Scene {
  ship!: Phaser.Physics.Arcade.Sprite;
  obstacles!: EntityGroup;
  cargoGroup!: EntityGroup;
  fuelTanks!: EntityGroup;
  powerUps!: EntityGroup;

  isPlaying = false;
  isPaused = false;
  baseSpeed = 300;
  distance = 0;
  /** Time played in this run. It stands still while paused; every timer below is measured on it. */
  elapsedMs = 0;
  invulnerableUntil = 0;
  powerUpEnds = new Map<PowerUpKind, number>();

  /** The wreck of the last run is still on screen, behind the game-over panel. */
  private needsReset = false;
  private keys?: Keys;
  private background: BackgroundDot[] = [];
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private gameSound = new GameSound();
  private spawnTimer = 0;
  private fuelTimer = 0;
  private pressureSpawnAt = Infinity;
  private flash = { color: 0, until: 0 };
  private knockback = { velocity: 0, until: 0 };

  constructor() {
    super('MainScene');
  }

  create() {
    this.createBackground();

    const { width, height } = this.scale;
    this.ship = this.physics.add.sprite(width / 2, height - SHIP_MARGIN, 'ship');
    this.ship.setBlendMode(Phaser.BlendModes.SCREEN);
    this.ship.setCollideWorldBounds(true);
    this.ship.setSize(this.ship.width * 0.7, this.ship.height * 0.7);

    this.obstacles = this.physics.add.group();
    this.cargoGroup = this.physics.add.group();
    this.fuelTanks = this.physics.add.group();
    this.powerUps = this.physics.add.group();
    this.physics.add.overlap(this.ship, this.obstacles, (_ship, item) => this.hitObstacle(item as Entity));
    this.physics.add.overlap(this.ship, this.cargoGroup, (_ship, item) => this.collectCargo(item as Entity));
    this.physics.add.overlap(this.ship, this.fuelTanks, (_ship, item) => this.collectFuel(item as Entity));
    this.physics.add.overlap(this.ship, this.powerUps, (_ship, item) => this.collectPowerUp(item as Entity));

    this.sparks = this.add.particles(0, 0, 'spark', {
      speed: { min: 40, max: 260 },
      lifespan: { min: 260, max: 520 },
      scale: { start: 1, end: 0.15 },
      alpha: { start: 0.9, end: 0 },
      blendMode: Phaser.BlendModes.ADD,
      emitting: false,
    });

    this.resetShip();
    this.setUpInput();

    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.game.events.on(Phaser.Core.Events.HIDDEN, this.onHidden, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
      this.game.events.off(Phaser.Core.Events.HIDDEN, this.onHidden, this);
      this.gameSound.destroy();
    });
  }

  private createBackground() {
    const { width, height } = this.scale;
    const add = (texture: string, count: number, scale: [number, number], alpha: [number, number], speed: [number, number]) => {
      for (let i = 0; i < count; i += 1) {
        const sprite = this.add.image(Math.random() * width, Math.random() * height, texture);
        sprite.setScale(Phaser.Math.FloatBetween(...scale)).setAlpha(Phaser.Math.FloatBetween(...alpha));
        if (texture === 'dust-streak') sprite.setBlendMode(Phaser.BlendModes.ADD);
        this.background.push({ sprite, depthSpeed: Phaser.Math.FloatBetween(...speed) });
      }
    };
    this.background = [];
    add('star', 240, [0.45, 1.7], [0.25, 1], [0.35, 1.4]);
    add('dust-streak', 36, [0.5, 1.4], [0.08, 0.28], [1.2, 2.4]);
  }

  private setUpInput() {
    // Two extra pointers, so two thumbs on a phone both register.
    this.input.addPointer(2);

    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    const { LEFT, RIGHT, A, D } = Phaser.Input.Keyboard.KeyCodes;
    this.keys = keyboard.addKeys({ left: LEFT, right: RIGHT, a: A, d: D }, false) as Keys;
    const togglePause = (event: KeyboardEvent) => {
      // Holding the key down must not flicker, and typing in a dialog is not a command.
      if (event.repeat || document.querySelector('[aria-modal="true"]')) return;
      // On the pause screen, Space on a focused button should press that button.
      if (this.isPaused && event.target instanceof HTMLButtonElement) return;
      useStore.getState().togglePause();
    };
    keyboard.on('keydown-P', togglePause);
    keyboard.on('keydown-SPACE', togglePause);
  }

  /** Phaser swallows these keys for the whole page, so it may only do that during play. */
  private captureKeys(on: boolean) {
    if (on) this.input.keyboard?.addCapture(GAME_KEYS);
    else this.input.keyboard?.clearCaptures();
  }

  private onResize(size: Phaser.Structs.Size) {
    const { width, height } = size;
    this.physics.world.setBounds(0, 0, width, height);
    this.ship.setPosition(Phaser.Math.Clamp(this.ship.x, SHIP_SIZE / 2, width - SHIP_SIZE / 2), height - SHIP_MARGIN);
    for (const { sprite } of this.background) {
      if (sprite.x > width || sprite.y > height) sprite.setPosition(Math.random() * width, Math.random() * height);
    }
  }

  private onHidden() {
    if (useStore.getState().gameState !== 'PLAYING') return;
    useStore.getState().setGameState('PAUSED');
    if (this.isPlaying) this.pauseWorld();
  }

  startGame() {
    this.isPlaying = true;
    this.needsReset = false;
    this.isPaused = false;
    this.distance = 0;
    this.baseSpeed = 300;
    this.elapsedMs = 0;
    this.spawnTimer = 0;
    this.fuelTimer = 0;
    this.pressureSpawnAt = Infinity;
    this.invulnerableUntil = 0;
    this.flash.until = 0;
    this.knockback.until = 0;
    this.powerUpEnds.clear();
    this.clearEntities();
    this.resetShip();
    this.physics.resume();
    this.captureKeys(true);
  }

  update(time: number, delta: number) {
    const { gameState, musicEnabled } = useStore.getState();

    if (gameState === 'PLAYING' && !this.isPlaying) this.startGame();
    if (!this.isPlaying) {
      if (gameState === 'GAME_OVER') return;
      if (this.needsReset) this.abortRun();
      this.paintSkin();
      return;
    }

    if (gameState === 'GAME_OVER') {
      this.gameOver();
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

    this.elapsedMs += delta;
    this.updateDifficulty();
    this.updatePowerUps();
    this.updateMines();

    const worldSpeed = this.powerUpEnds.has('Slow Motion') ? this.baseSpeed * 0.58 : this.baseSpeed;
    this.scrollBackground(time, delta, worldSpeed);
    this.moveEntities(delta, worldSpeed);
    if (this.powerUpEnds.has('Magnet')) this.pullWithMagnet(delta);
    this.handleSpawning(delta);
    this.steerShip();
    this.paintShip();
    this.burnFuel(delta);

    // 30 m/s at base speed, up to 80 m/s. The server checks runs against these limits.
    this.distance += (this.baseSpeed * delta) / 10000;
    useStore.getState().setProgress(Math.floor(this.distance), Math.floor(this.elapsedMs / 1000));
  }

  private updateDifficulty() {
    const seconds = this.elapsedMs / 1000;
    const speedScale = useStore.getState().gameConfig.difficultySpeedScale || 1;
    this.baseSpeed = 300 + Math.min(500, (seconds * 6.5 + this.distance * 0.22) * speedScale);
  }

  private updatePowerUps() {
    let longest: { type: PowerUpKind; secondsLeft: number } | null = null;
    let longestMs = 0;
    for (const [type, end] of this.powerUpEnds) {
      const remaining = end - this.elapsedMs;
      if (remaining <= 0) {
        this.powerUpEnds.delete(type);
      } else if (remaining > longestMs) {
        longestMs = remaining;
        longest = { type, secondsLeft: Math.ceil(remaining / 1000) };
      }
    }
    useStore.getState().setActivePowerUp(longest);
  }

  private burnFuel(delta: number) {
    this.fuelTimer += delta;
    if (this.fuelTimer < 1000) return;
    this.fuelTimer -= 1000;
    useStore.getState().drainFuel(2 + Math.min(3, this.elapsedMs / 60000));
  }

  private scrollBackground(time: number, delta: number, worldSpeed: number) {
    const { width, height } = this.scale;
    const step = (worldSpeed * delta) / 1000;
    for (const { sprite, depthSpeed } of this.background) {
      sprite.y += step * depthSpeed;
      if (sprite.y > height + 25) {
        sprite.y = -30;
        sprite.x = Math.random() * width;
      }
    }
    // A slow shimmer on part of the stars is enough to keep the sky alive.
    for (let i = Math.floor(time / 16) % 8; i < 240; i += 8) {
      const { sprite } = this.background[i];
      sprite.alpha = 0.6 + 0.4 * Math.sin((time + sprite.x * 40) / 600);
    }
  }

  private moveEntities(delta: number, worldSpeed: number) {
    const { width, height } = this.scale;
    const seconds = delta / 1000;
    for (const group of [this.obstacles, this.cargoGroup, this.fuelTanks, this.powerUps]) {
      // getChildren returns a copy, so destroying inside the loop is safe.
      for (const child of group.getChildren() as Entity[]) {
        child.y += worldSpeed * (child.getData('speedMultiplier') ?? 1) * seconds;
        child.x += (child.getData('drift') ?? 0) * seconds;
        child.angle += (child.getData('spin') ?? 0) * seconds;
        if (child.y > height + 70 || child.x < -80 || child.x > width + 80) child.destroy();
      }
    }
  }

  private pullWithMagnet(delta: number) {
    for (const group of [this.cargoGroup, this.fuelTanks, this.powerUps]) {
      for (const child of group.getChildren() as Entity[]) {
        const distance = Phaser.Math.Distance.Between(this.ship.x, this.ship.y, child.x, child.y);
        if (distance > MAGNET_RANGE) continue;
        const pull = Math.min(1, (1 - distance / MAGNET_RANGE) * delta * 0.012);
        child.x = Phaser.Math.Linear(child.x, this.ship.x, pull);
        child.y = Phaser.Math.Linear(child.y, this.ship.y, pull);
      }
    }
  }

  private handleSpawning(delta: number) {
    if (this.elapsedMs >= this.pressureSpawnAt) {
      this.pressureSpawnAt = Infinity;
      this.spawnEntity(true);
    }

    const seconds = this.elapsedMs / 1000;
    const spawnScale = useStore.getState().gameConfig.difficultySpawnScale || 1;
    const interval = Math.max(380, 1080 - seconds * 9 - this.distance * 0.15) / spawnScale;
    this.spawnTimer += delta;
    if (this.spawnTimer <= interval) return;

    this.spawnTimer = 0;
    this.spawnEntity();
    if (Math.random() < Phaser.Math.Clamp((seconds - 20) / 140, 0, 0.35)) this.pressureSpawnAt = this.elapsedMs + 130;
  }

  private steerShip() {
    let left = this.keys?.left.isDown || this.keys?.a.isDown;
    let right = this.keys?.right.isDown || this.keys?.d.isDown;
    for (const pointer of this.input.manager.pointers) {
      if (!pointer.isDown) continue;
      if (pointer.x < this.scale.width / 2) left = true;
      else right = true;
    }

    const direction = left ? -1 : right ? 1 : 0;
    const speed = useStore.getState().selectedSkinId === 'gold' ? 454 : 420;
    const push = this.elapsedMs < this.knockback.until ? this.knockback.velocity : 0;
    this.ship.setVelocityX(direction * speed + push);
    this.ship.setAngle(-90 + direction * 6);
  }

  /** Works out the ship's colour and blinking from the current state, most important first. */
  private paintShip() {
    const hurt = this.elapsedMs < this.invulnerableUntil;
    this.ship.setAlpha(hurt && Math.floor((this.invulnerableUntil - this.elapsedMs) / 100) % 2 === 1 ? 0.3 : 1);

    if (this.powerUpEnds.has('Shield')) this.ship.setTint(POWER_UPS.Shield.color);
    else if (hurt) this.ship.setTint(0xff3366);
    else if (this.elapsedMs < this.flash.until) this.ship.setTint(this.flash.color);
    else this.paintSkin();
  }

  private paintSkin() {
    const { shipSkins, selectedSkinId } = useStore.getState();
    const skin = shipSkins.find((item) => item.id === selectedSkinId);
    if (!skin || skin.id === 'standard') this.ship.clearTint();
    else this.ship.setTint(Phaser.Display.Color.HexStringToColor(skin.color).color);
  }

  spawnEntity(forceObstacle = false) {
    const x = Phaser.Math.Between(50, this.scale.width - 50);
    const seconds = this.elapsedMs / 1000;
    const obstacleChance = forceObstacle ? 1 : Phaser.Math.Clamp(0.48 + seconds / 260, 0.48, 0.72);
    const roll = Math.random();
    if (roll < obstacleChance) this.spawnObstacle(x, seconds);
    else if (roll < obstacleChance + 0.2) this.spawnCargo(x);
    else if (roll < obstacleChance + 0.33) this.spawnFuel(x);
    else this.spawnPowerUp(x);
  }

  private place(group: EntityGroup, x: number, texture: string, size: number, data: Record<string, unknown>): Entity {
    const item = group.create(x, -50, texture) as Entity;
    item.setDisplaySize(size, size);
    item.setBlendMode(Phaser.BlendModes.SCREEN);
    item.setData(data);
    return item;
  }

  private spawnObstacle(x: number, seconds: number) {
    const roll = Math.random();
    let obstacle: Entity;
    if (seconds > 22 && roll < 0.24) {
      obstacle = this.place(this.obstacles, x, 'mine', ITEM_SIZE, {
        kind: 'Mine', damage: 50, speedMultiplier: 0.86,
        drift: Phaser.Math.Between(-25, 25), spin: Phaser.Math.Between(-70, 70),
      });
    } else if (seconds > 14 && roll < 0.48) {
      obstacle = this.place(this.obstacles, x, 'debris', ITEM_SIZE, {
        kind: 'Debris', damage: 12, speedMultiplier: 1.25,
        drift: Phaser.Math.Between(-55, 55), spin: Phaser.Math.Between(120, 240),
      });
    } else {
      obstacle = this.place(this.obstacles, x, 'asteroid', Phaser.Math.Between(92, 154), {
        kind: 'Asteroid', damage: 25, speedMultiplier: Phaser.Math.FloatBetween(0.92, 1.08),
        drift: Phaser.Math.Between(-18, 18), spin: Phaser.Math.Between(-45, 45),
      });
    }
    obstacle.setSize(obstacle.width * 0.65, obstacle.height * 0.65);
  }

  spawnCargo(x: number) {
    if (Math.random() < 0.32) {
      const cache = this.place(this.cargoGroup, x, 'data-cache', ITEM_SIZE, { score: 30, cargo: 3, label: 'DATA CACHE +30', spin: 20 });
      this.useRoundHitbox(cache);
    } else {
      this.place(this.cargoGroup, x, 'cargo', ITEM_SIZE, { score: 10, cargo: 1, label: 'CARGO +10', spin: 45 });
    }
  }

  private spawnFuel(x: number) {
    const fuel = this.place(this.fuelTanks, x, 'fuel', ITEM_SIZE, { spin: 35 });
    fuel.setSize(fuel.width * 0.8, fuel.height * 0.8);
  }

  spawnPowerUp(x: number) {
    const type = Phaser.Utils.Array.GetRandom(Object.keys(POWER_UPS)) as PowerUpKind;
    const powerUp = this.place(this.powerUps, x, POWER_UPS[type].texture, ITEM_SIZE, { type, spin: 80 });
    powerUp.setBlendMode(Phaser.BlendModes.ADD);
    this.useRoundHitbox(powerUp);
  }

  /** A circle in the middle of the sprite, a little smaller than the picture. */
  private useRoundHitbox(item: Entity) {
    const radius = item.width * 0.4;
    item.setCircle(radius, item.width / 2 - radius, item.height / 2 - radius);
  }

  /** Mines light up when the ship is near and go off just before they touch it. */
  private updateMines() {
    for (const mine of this.obstacles.getChildren() as Entity[]) {
      if (mine.getData('kind') !== 'Mine') continue;
      const distance = Phaser.Math.Distance.Between(this.ship.x, this.ship.y, mine.x, mine.y);
      if (distance < 40) this.hitObstacle(mine);
      else if (distance < 150) mine.setTint(0xff005a);
      else mine.clearTint();
    }
  }

  hitObstacle(obstacle: Entity) {
    if (!obstacle.active) return;
    const { x, y } = this.ship;

    if (this.powerUpEnds.has('Shield')) {
      obstacle.destroy();
      this.showBurst(x, y, POWER_UPS.Shield.color, 12);
      this.showFloatingText('SHIELD', x, y - 42, POWER_UPS.Shield.color);
      this.gameSound.tone(220, 0.08, 'triangle', 0.05);
      return;
    }
    if (this.elapsedMs < this.invulnerableUntil) return;

    const kind: string = obstacle.getData('kind');
    const damage: number = obstacle.getData('damage');
    obstacle.destroy();

    const store = useStore.getState();
    if (kind === 'Mine') {
      store.drainFuel(damage, 'REASON: CATASTROPHIC DETONATION');
    } else if (kind === 'Debris') {
      store.drainFuel(damage, 'REASON: DEBRIS COLLISION');
      this.knockback = { velocity: Math.random() > 0.5 ? 400 : -400, until: this.elapsedMs + KNOCKBACK_MS };
    } else {
      store.damageShip(damage, 'REASON: HULL COMPROMISED');
    }

    // The next frame plays the explosion if this was the last hit.
    if (useStore.getState().gameState === 'GAME_OVER') return;
    this.invulnerableUntil = this.elapsedMs + INVULNERABLE_MS;
    this.cameras.main.shake(180, kind === 'Mine' ? 0.03 : 0.02);
    this.cameras.main.flash(120, 255, 30, 80);
    this.showBurst(x, y, 0xff3366, 18);
    this.showFloatingText(kind.toUpperCase(), x, y - 40, 0xff3366);
    this.gameSound.tone(80, 0.16, 'sawtooth', 0.07);
  }

  private collectCargo(cargo: Entity) {
    if (!cargo.active) return;
    const double = this.powerUpEnds.has('Double Score');
    const { score, cargo: amount, label } = cargo.data.values as { score: number; cargo: number; label: string };
    cargo.destroy();
    useStore.getState().collect(double ? score * 2 : score, amount);

    const color = double ? POWER_UPS['Double Score'].color : 0xff00ff;
    this.showBurst(this.ship.x, this.ship.y - 20, color, 12);
    this.showFloatingText(double ? `${label} x2` : label, this.ship.x, this.ship.y - 45, color);
    this.gameSound.tone(double ? 880 : 660, 0.08, 'sine', 0.05);
    this.flash = { color: double ? color : 0xffff00, until: this.elapsedMs + PICKUP_FLASH_MS };
  }

  private collectFuel(fuel: Entity) {
    if (!fuel.active) return;
    fuel.destroy();
    useStore.getState().replenishFuel(30);
    this.showBurst(this.ship.x, this.ship.y - 20, 0x00aaff, 14);
    this.showFloatingText('FUEL +30', this.ship.x, this.ship.y - 45, 0x00aaff);
    this.gameSound.tone(500, 0.1, 'triangle', 0.05);
    this.flash = { color: 0x00aaff, until: this.elapsedMs + PICKUP_FLASH_MS };
  }

  collectPowerUp(powerUp: Entity) {
    if (!powerUp.active) return;
    const type = powerUp.getData('type') as PowerUpKind;
    const { color, seconds } = POWER_UPS[type];
    powerUp.destroy();
    this.powerUpEnds.set(type, this.elapsedMs + seconds * 1000);
    this.showBurst(this.ship.x, this.ship.y - 20, color, 18);
    this.showFloatingText(type.toUpperCase(), this.ship.x, this.ship.y - 50, color);
    this.gameSound.tone(type === 'Slow Motion' ? 320 : 720, 0.12, 'square', 0.045);
  }

  private gameOver() {
    this.isPlaying = false;
    this.needsReset = true;
    this.isPaused = false;
    this.captureKeys(false);
    this.gameSound.stopMusic();
    this.physics.pause();
    useStore.getState().finishRun(Math.floor(this.distance), Math.floor(this.elapsedMs / 1000));

    this.cameras.main.shake(300, 0.04);
    this.cameras.main.flash(200, 255, 30, 80);
    this.showBurst(this.ship.x, this.ship.y, 0xff3366, 40);
    this.gameSound.tone(60, 0.4, 'sawtooth', 0.15);
    this.ship.setTint(0xff0000).setAlpha(1);
    this.tweens.add({ targets: this.ship, alpha: 0, scale: this.ship.scale * 1.25, duration: 260, ease: 'Quad.easeOut' });
  }

  private abortRun() {
    this.isPlaying = false;
    this.needsReset = false;
    this.isPaused = false;
    this.captureKeys(false);
    this.gameSound.stopMusic();
    this.physics.resume();
    this.tweens.resumeAll();
    this.powerUpEnds.clear();
    this.clearEntities();
    this.resetShip();
    useStore.getState().setActivePowerUp(null);
  }

  private pauseWorld() {
    if (this.isPaused) return;
    this.isPaused = true;
    this.physics.pause();
    this.tweens.pauseAll();
    this.sparks.pause();
    this.captureKeys(false);
    this.gameSound.stopMusic();
  }

  private resumeWorld() {
    this.isPaused = false;
    this.physics.resume();
    this.tweens.resumeAll();
    this.sparks.resume();
    this.captureKeys(true);
  }

  private clearEntities() {
    for (const group of [this.obstacles, this.cargoGroup, this.fuelTanks, this.powerUps]) group.clear(true, true);
  }

  private resetShip() {
    this.tweens.killTweensOf(this.ship);
    this.ship.setPosition(this.scale.width / 2, this.scale.height - SHIP_MARGIN);
    this.ship.setVelocity(0, 0).setAngle(-90).setAlpha(1).setDisplaySize(SHIP_SIZE, SHIP_SIZE);
    this.paintSkin();
  }

  private showBurst(x: number, y: number, color: number, count: number) {
    this.sparks.setParticleTint(color);
    this.sparks.explode(count, x, y);
  }

  private showFloatingText(text: string, x: number, y: number, color: number) {
    const label = this.add.text(x, y, text, {
      color: `#${color.toString(16).padStart(6, '0')}`,
      fontFamily: 'Orbitron, Arial, sans-serif',
      fontSize: '16px',
      fontStyle: 'bold',
      stroke: '#020408',
      strokeThickness: 4,
    });
    label.setOrigin(0.5).setDepth(20);
    this.tweens.add({ targets: label, y: y - 36, alpha: 0, duration: 700, ease: 'Quad.easeOut', onComplete: () => label.destroy() });
  }
}
