import type { PowerUpKind } from '../store/useStore';

/** Used by the game scene and by the pilot manual, so the two cannot disagree. */
export const POWER_UPS: Record<PowerUpKind, { texture: string; seconds: number; color: number }> = {
  Shield: { texture: 'power-shield', seconds: 9, color: 0x63ff8f },
  Magnet: { texture: 'power-magnet', seconds: 8, color: 0xff4fd8 },
  'Double Score': { texture: 'power-double', seconds: 8.5, color: 0xffd166 },
  'Slow Motion': { texture: 'power-slow', seconds: 5.5, color: 0x73c2ff },
};
