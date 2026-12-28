import Phaser from 'phaser';
import { SPRITES, spriteUrl } from '../sprites';

export class Preloader extends Phaser.Scene {
  constructor() {
    super('Preloader');
  }

  preload() {
    const x = this.scale.width / 2;
    const y = this.scale.height / 2;
    const bar = this.add.graphics();
    this.load.on('progress', (value: number) => bar.clear().fillStyle(0x00ffcc).fillRect(x - 150, y - 3, 300 * value, 6));
    // The first floating text needs this font, and a canvas does not wait for one.
    void document.fonts?.load('bold 16px Orbitron');

    for (const name of SPRITES) this.load.image(name, spriteUrl(name));
  }

  create() {
    // The simplest shapes are drawn here instead of being loaded.
    const pen = this.make.graphics({}, false);
    pen.fillStyle(0xffffff).fillCircle(2, 2, 2).generateTexture('star', 4, 4).clear();
    pen.fillStyle(0xffffff).fillCircle(5, 5, 5).generateTexture('spark', 10, 10).clear();
    pen.fillStyle(0x5de8ff, 0.7).fillRect(0, 0, 2, 18).generateTexture('dust-streak', 2, 18).destroy();
    this.scene.start('MainScene');
  }
}
