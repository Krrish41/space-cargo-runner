import Phaser from 'phaser';
import type { PaintLook } from '../lib/paints';
import { ATLAS } from './scenes/Preloader';

interface TrailLight {
  sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  bornAt: number;
}

const TRAIL_MS = 760;
/** How far a light falls behind in one millisecond. */
const TRAIL_SPEED = 0.26;
/** The light runs from the nose to the engines once in this time. */
const SHINE_MS = 3400;

const channel = (color: number, shift: number) => (color >> shift) & 255;
const blend = (from: number, to: number, share: number) =>
  [16, 8, 0].reduce((sum, shift) => sum | (Math.round(channel(from, shift) + (channel(to, shift) - channel(from, shift)) * share) << shift), 0);
const number = (color: string) => parseInt(color.slice(1), 16);

/**
 * A bought paint on the ship of a run: colours that drift over the hull, a light that runs along it,
 * and a trail. It only draws. Nothing in here knows or changes the rules of the run.
 */
export class PaintJob {
  private scene: Phaser.Scene;
  private shine: Phaser.GameObjects.Image;
  private trail: TrailLight[] = [];
  private next = 0;
  private lastAt = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.shine = scene.add.image(0, 0, ATLAS, 'ship-bare').setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
  }

  /** The four corners of the hull take different colours, and each one changes slowly. */
  coat(ship: Phaser.GameObjects.Image, { hull }: PaintLook, now: number): void {
    const [from, to] = hull.map(number);
    const corner = (phase: number) => blend(from, to, 0.5 + 0.5 * Math.sin(now / 900 + phase));
    ship.setTint(corner(0), corner(1.9), corner(3.1), corner(5));
  }

  /** The running light and the trail. Without `moves`, the ship keeps only its colours. */
  draw(ship: Phaser.GameObjects.Image, look: PaintLook, now: number, engineY: number, moves: boolean): void {
    const at = ((now % SHINE_MS) / SHINE_MS) * 2.6 - 0.8;
    const light = (place: number) => blend(0, number(look.shine), moves ? Math.exp(-(((place - at) / 0.33) ** 2)) * 0.75 : 0.18);
    // The picture lies on its side, so the nose is at its right edge.
    const [nose, tail] = [light(0), light(1)];
    this.shine.setVisible(true).setPosition(ship.x, ship.y).setAngle(ship.angle).setScale(ship.scaleX, ship.scaleY).setAlpha(ship.alpha);
    this.shine.setDepth(ship.depth + 0.1).setTint(tail, nose, tail, nose);
    if (moves) this.drawTrail(ship, look, now, engineY);
  }

  hide(): void {
    this.shine.setVisible(false);
    for (const { sprite } of this.trail) sprite.setVisible(false);
  }

  private drawTrail(ship: Phaser.GameObjects.Image, { hull, trail }: PaintLook, now: number, engineY: number): void {
    while (this.trail.length < trail) {
      const sprite = this.scene.add.image(0, 0, ATLAS, 'glow').setBlendMode(Phaser.BlendModes.ADD).setDepth(-0.6).setVisible(false);
      this.trail.push({ sprite, x: 0, y: 0, bornAt: -Infinity });
    }
    if (now < this.lastAt) {
      this.lastAt = now;
      for (const light of this.trail) light.bornAt = -Infinity;
    }
    if (now - this.lastAt >= TRAIL_MS / trail) {
      this.lastAt = now;
      this.next = (this.next + 1) % trail;
      const side = this.next % 2 ? 1 : -1;
      Object.assign(this.trail[this.next], { x: ship.x + side * ship.displayWidth * 0.1, y: engineY, bornAt: now });
    }
    this.trail.forEach(({ sprite, x, y, bornAt }, index) => {
      const age = (now - bornAt) / TRAIL_MS;
      sprite.setVisible(index < trail && age < 1);
      if (age >= 1) return;
      const size = ship.displayWidth * (0.34 - 0.22 * age);
      sprite.setPosition(x, y + age * TRAIL_MS * TRAIL_SPEED).setDisplaySize(size, size);
      sprite.setTint(number(hull[index % 2])).setAlpha(0.75 * (1 - age) * ship.alpha);
    });
  }
}
