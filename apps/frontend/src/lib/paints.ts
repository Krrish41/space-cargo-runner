import { PAINTS } from 'shared';
import type { PaintId, PilotProfile } from 'shared';

/** How a paint looks. The hangar, the run and the small marks are all drawn from these colours. */
export interface PaintLook {
  id: PaintId;
  name: string;
  price: number;
  /** The hull drifts between these two. */
  hull: [string, string];
  /** The light that runs over it. */
  shine: string;
  /** Engines and lamps. */
  glow: string;
  /** How many lights the ship leaves behind in a run. */
  trail: number;
}

const COLOURS: Record<PaintId, Pick<PaintLook, 'hull' | 'shine' | 'glow' | 'trail'>> = {
  steel: { hull: ['#f2f7ff', '#6d8199'], shine: '#ffffff', glow: '#bfe4ff', trail: 6 },
  aurora: { hull: ['#1fffa9', '#2a7bff'], shine: '#c8fff0', glow: '#2dffc4', trail: 10 },
  ember: { hull: ['#ff5a1f', '#ffc247'], shine: '#fff0c2', glow: '#ff8a2b', trail: 14 },
};

export const PAINT_LOOKS: PaintLook[] = PAINTS.map((paint) => ({ ...paint, ...COLOURS[paint.id] }));

export const lookOf = (id: string | null | undefined): PaintLook | undefined => PAINT_LOOKS.find((look) => look.id === id);

/** The paint on the ship of this pilot, if it was bought. */
export const wornPaint = ({ paint, paints }: PilotProfile): PaintLook | undefined => (paint && paints?.includes(paint) ? lookOf(paint) : undefined);

export const gradientOf = ({ hull, shine }: PaintLook): string => `linear-gradient(115deg, ${hull[0]}, ${hull[1]} 35%, ${shine} 50%, ${hull[0]} 65%, ${hull[1]})`;
