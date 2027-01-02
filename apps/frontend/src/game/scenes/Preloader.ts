import Phaser from 'phaser';
import { loadPictures, loadSky, SPRITES } from '../sprites';

/** The one texture with every picture of the game on it. */
export const ATLAS = 'atlas';
export const SKY = 'sky';
/** The simple shapes are on it four times as large as they are used, so they stay sharp on phones. */
export const SHAPE_SCALE = 1 / 4;

const CELL = 256;
/** Free space around each picture. Without it, neighbours shine through when they are drawn small. */
const MARGIN = 8;

type Frame = [name: string, x: number, y: number, width: number, height: number];

/**
 * Puts all pictures on one texture. The scene is then drawn in one go, and nothing has
 * to be prepared when a new kind of thing appears, which used to stop the game for a moment.
 */
export class Preloader extends Phaser.Scene {
  constructor() {
    super('Preloader');
  }

  create() {
    let closed = false;
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      closed = true;
    });
    // The first floating text needs this font, and a canvas does not wait for one.
    void document.fonts?.load('bold 16px Orbitron');

    void Promise.all([loadPictures(), loadSky()]).then(([pictures, sky]) => {
      if (closed) return;
      if (sky) this.textures.addImage(SKY, sky);
      const { canvas, frames } = drawAtlas(pictures);
      const atlas = this.textures.addCanvas(ATLAS, canvas)!;
      for (const [name, x, y, width, height] of frames) atlas.add(name, 0, x, y, width, height);
      this.scene.start('MainScene');
    });
  }
}

function drawAtlas(pictures: (HTMLImageElement | null)[]): { canvas: HTMLCanvasElement; frames: Frame[] } {
  const canvas = document.createElement('canvas');
  canvas.width = CELL * 4;
  canvas.height = CELL * 4;
  const pen = canvas.getContext('2d')!;
  const frames: Frame[] = [];

  const circle = (name: string, x: number, y: number, size: number) => {
    pen.beginPath();
    pen.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    pen.fill();
    frames.push([name, x, y, size, size]);
  };

  pen.fillStyle = '#ffffff';
  const size = CELL - 2 * MARGIN;
  pictures.forEach((picture, index) => {
    const x = (index % 4) * CELL + MARGIN;
    const y = Math.floor(index / 4) * CELL + MARGIN;
    // A thing without its picture must still be seen, or it could not be dodged.
    if (!picture) return circle(SPRITES[index], x, y, size);
    pen.drawImage(picture, x, y, size, size);
    frames.push([SPRITES[index], x, y, size, size]);
  });

  // The ship without its own colours, for the paints. It takes the last free place.
  const [bareX, bareY] = [3 * CELL + MARGIN, 2 * CELL + MARGIN];
  const bare = pen.getImageData(MARGIN, MARGIN, size, size);
  for (let i = 0; i < bare.data.length; i += 4) {
    const [red, green, blue] = bare.data.subarray(i, i + 3);
    bare.data.fill(Math.min(255, (red * 0.35 + green * 0.35 + blue * 0.3) * 2.1 + 14), i, i + 3);
  }
  pen.putImageData(bare, bareX, bareY);
  frames.push(['ship-bare', bareX, bareY, size, size]);

  // The simplest shapes are drawn here instead of being loaded. They go below the pictures.
  const top = 3 * CELL + MARGIN;
  circle('star', MARGIN, top, 16);
  circle('spark', 48, top, 40);
  pen.fillStyle = 'rgba(93, 232, 255, 0.7)';
  pen.fillRect(112, top, 8, 72);
  frames.push(['dust-streak', 112, top, 8, 72]);

  const light = (name: string, x: number, width: number, height: number, stops: [at: number, alpha: number][]) => {
    const radius = width / 2;
    const fade = pen.createRadialGradient(radius, radius, 0, radius, radius, radius);
    for (const [at, alpha] of stops) fade.addColorStop(at, `rgba(255, 255, 255, ${alpha})`);
    pen.save();
    pen.translate(x, top);
    // A circle of light, drawn out into a tail if it is higher than wide.
    pen.beginPath();
    pen.rect(0, 0, width, radius);
    pen.clip();
    pen.fillStyle = fade;
    pen.fillRect(0, 0, width, radius);
    pen.restore();
    pen.save();
    pen.translate(x, top + radius);
    pen.scale(1, (height - radius) / radius);
    pen.translate(0, -radius);
    pen.beginPath();
    pen.rect(0, radius, width, radius);
    pen.clip();
    pen.fillStyle = fade;
    pen.fillRect(0, radius, width, radius);
    pen.restore();
    frames.push([name, x, top, width, height]);
  };
  light('glow', 144, 192, 192, [[0, 1], [0.25, 0.5], [0.6, 0.12], [1, 0]]);
  light('ring', 352, 224, 224, [[0, 0], [0.72, 0], [0.9, 0.9], [0.94, 1], [1, 0]]);
  light('flame', 592, 56, 224, [[0, 1], [0.35, 0.85], [1, 0]]);

  pen.fillStyle = '#ffffff';
  pen.beginPath();
  pen.moveTo(664, top + 6);
  pen.lineTo(704, top);
  pen.lineTo(696, top + 30);
  pen.lineTo(676, top + 44);
  pen.fill();
  frames.push(['shard', 664, top, 40, 44]);
  return { canvas, frames };
}