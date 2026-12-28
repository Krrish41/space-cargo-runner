const files = import.meta.glob<string>('../assets/*.webp', { eager: true, query: '?url', import: 'default' });

export const spriteUrl = (name: string): string => files[`../assets/${name}.webp`];

/** Every picture the game scene draws. */
export const SPRITES = [
  'ship', 'asteroid', 'mine', 'debris', 'cargo', 'data-cache', 'fuel',
  'power-shield', 'power-magnet', 'power-double', 'power-slow',
];

/** Starts the downloads at once, while the game engine is still loading. */
export function preloadSprites(): void {
  for (const name of SPRITES) new Image().src = spriteUrl(name);
}