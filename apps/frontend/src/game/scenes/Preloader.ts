import Phaser from 'phaser';

const SPRITES = [
  'ship', 'asteroid', 'mine', 'debris', 'cargo', 'data-cache', 'fuel',
  'power-shield', 'power-magnet', 'power-double', 'power-slow',
];

export class Preloader extends Phaser.Scene {
  constructor() {
    super('Preloader');
  }

  preload() {
    const x = this.scale.width / 2;
    const y = this.scale.height / 2;
    const bar = this.add.rectangle(x - 150, y, 0, 6, 0x00ffcc).setOrigin(0, 0.5);
    this.load.on('progress', (value: number) => bar.setSize(300 * value, 6));

    for (const name of SPRITES) this.load.image(name, `${import.meta.env.BASE_URL}assets/${name}.webp`);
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
