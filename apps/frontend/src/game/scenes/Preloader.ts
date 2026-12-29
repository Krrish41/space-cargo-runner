import Phaser from 'phaser';
import { loadPictures, SPRITES } from '../sprites';

/** The one texture with every picture of the game on it. */
export const ATLAS = 'atlas';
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

    void loadPictures().then((pictures) => {
      if (closed) return;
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

  // The simplest shapes are drawn here instead of being loaded. They go below the pictures.
  const top = 3 * CELL + MARGIN;
  circle('star', MARGIN, top, 16);
  circle('spark', 48, top, 40);
  pen.fillStyle = 'rgba(93, 232, 255, 0.7)';
  pen.fillRect(112, top, 8, 72);
  frames.push(['dust-streak', 112, top, 8, 72]);
  return { canvas, frames };
}