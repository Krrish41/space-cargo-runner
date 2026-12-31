const files = import.meta.glob<string>('../assets/*.webp', { eager: true, query: '?url', import: 'default' });

export const spriteUrl = (name: string): string => files[`../assets/${name}.webp`];

/** Every picture the game scene draws. */
export const SPRITES = [
  'ship', 'asteroid', 'mine', 'debris', 'cargo', 'data-cache', 'fuel',
  'power-shield', 'power-magnet', 'power-double', 'power-slow',
];

async function load(name: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = spriteUrl(name);
  return image.decode().then(() => image, () => null);
}

/** The sky is too large for the texture with the small pictures, and a run also works without it. */
export const loadSky = () => load('deep-space');

let pictures: Promise<(HTMLImageElement | null)[]> | undefined;

/**
 * Loads all of them, in the order of SPRITES. The first call is made while the game engine
 * is still loading. A picture that cannot be loaded is null.
 */
export function loadPictures(): Promise<(HTMLImageElement | null)[]> {
  pictures ??= Promise.all(SPRITES.map(load));
  return pictures;
}