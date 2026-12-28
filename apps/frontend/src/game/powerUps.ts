import type { PowerUpKind } from 'shared';

/** Pictures and colours of the power-ups. How long they last is a rule: POWER_UP_SECONDS in the simulation. */
export const POWER_UPS: Record<PowerUpKind, { texture: string; color: number }> = {
  Shield: { texture: 'power-shield', color: 0x63ff8f },
  Magnet: { texture: 'power-magnet', color: 0xff4fd8 },
  'Double Score': { texture: 'power-double', color: 0xffd166 },
  'Slow Motion': { texture: 'power-slow', color: 0x73c2ff },
};
