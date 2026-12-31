import type { Box } from './renderer';

export interface Sign {
  box: Box;
  picture: HTMLCanvasElement;
}

let last: { key: string; picture: HTMLCanvasElement } | null = null;

/** Draws a heading as a neon sign, letter by letter where the page has put it: red holds the tubes, green their glow. */
export function drawSign(heading: HTMLElement): Sign {
  const { fontFamily, fontSize, fontWeight } = getComputedStyle(heading);
  const size = parseFloat(fontSize);
  const outer = heading.getBoundingClientRect();
  const margin = size * 1.1;
  const box = { x: outer.x - margin, y: outer.y - margin, width: outer.width + 2 * margin, height: outer.height + 2 * margin };

  const key = [outer.width, outer.height, size, document.fonts.check(`${fontWeight} 40px Orbitron`)].join();
  if (last?.key === key) return { box, picture: last.picture };

  const sharpness = Math.min(2, 2048 / box.width);
  const picture = document.createElement('canvas');
  picture.width = Math.round(box.width * sharpness);
  picture.height = Math.round(box.height * sharpness);
  const pen = picture.getContext('2d')!;
  pen.scale(sharpness, sharpness);
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, box.width, box.height);
  pen.font = `${fontWeight} ${size}px ${fontFamily}`;
  pen.globalCompositeOperation = 'lighter';

  const letters: [letter: string, x: number, y: number][] = [];
  const range = document.createRange();
  const texts = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = pen.measureText('M');
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    for (let i = 0; i < text.length; i += 1) {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const at = range.getBoundingClientRect();
      if (at.width) letters.push([text.data[i].toUpperCase(), at.x - box.x, at.y - box.y + (at.height * ascent) / (ascent + descent)]);
    }
  }

  // Only the shadow of these letters falls on the picture. Safari knows no other way to blur.
  const aside = box.width * 2;
  for (const [blur, light] of [[0.9, 0.55], [0.35, 0.6], [0.1, 0.7]]) {
    pen.shadowColor = `rgba(0, 255, 0, ${light})`;
    pen.shadowBlur = size * blur * sharpness;
    pen.shadowOffsetX = aside * sharpness;
    pen.fillStyle = '#000';
    for (const [letter, x, y] of letters) pen.fillText(letter, x - aside, y);
  }
  pen.shadowColor = 'transparent';
  pen.fillStyle = '#f00';
  for (const [letter, x, y] of letters) pen.fillText(letter, x, y);

  last = { key, picture };
  return { box, picture };
}
