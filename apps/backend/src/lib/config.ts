import type { GameConfig } from '@prisma/client';
import { prisma } from './prisma';

export const CONFIG_DEFAULTS = {
  shieldUpgradeBaseCost: 150,
  fuelUpgradeBaseCost: 125,
  minClaimAmount: 100,
  coinToTokenRate: 1,
  difficultySpeedScale: 1,
  difficultySpawnScale: 1,
  maintenanceMode: false,
  instantPayoutPilot: 1000,
  instantPayoutTotal: 10_000,
};

export type GameConfigValues = typeof CONFIG_DEFAULTS;

// Whole-number columns need whole numbers, and a scale of 0 would stop the game.
const LIMITS = {
  shieldUpgradeBaseCost: { min: 1, max: 1_000_000, whole: true },
  fuelUpgradeBaseCost: { min: 1, max: 1_000_000, whole: true },
  // The token contract refuses claims below 100 tokens.
  minClaimAmount: { min: 100, max: 1_000_000, whole: true },
  coinToTokenRate: { min: 1, max: 1000, whole: true },
  difficultySpeedScale: { min: 0.1, max: 5, whole: false },
  difficultySpawnScale: { min: 0.1, max: 5, whole: false },
  // 0 sends every withdrawal to the admin.
  instantPayoutPilot: { min: 0, max: 100_000_000, whole: true },
  instantPayoutTotal: { min: 0, max: 100_000_000, whole: true },
} as const;

const CACHE_MS = 30_000;
let cache: { values: GameConfigValues; expiresAt: number } | null = null;

function pick(row: GameConfig): GameConfigValues {
  return {
    shieldUpgradeBaseCost: row.shieldUpgradeBaseCost,
    fuelUpgradeBaseCost: row.fuelUpgradeBaseCost,
    minClaimAmount: row.minClaimAmount,
    coinToTokenRate: row.coinToTokenRate,
    difficultySpeedScale: row.difficultySpeedScale,
    difficultySpawnScale: row.difficultySpawnScale,
    maintenanceMode: row.maintenanceMode,
    instantPayoutPilot: row.instantPayoutPilot,
    instantPayoutTotal: row.instantPayoutTotal,
  };
}

/**
 * Admin-tunable settings. If they cannot be read, the last known ones stay valid. Without
 * any it throws: the defaults must not open payouts that the admin has closed.
 */
export async function getGameConfig(): Promise<GameConfigValues> {
  if (cache && cache.expiresAt > Date.now()) return cache.values;
  try {
    const row = await prisma.gameConfig.findUnique({ where: { id: 'singleton' } });
    const values = row ? pick(row) : { ...CONFIG_DEFAULTS };
    cache = { values, expiresAt: Date.now() + CACHE_MS };
    return values;
  } catch (error) {
    console.error('Config read failed:', error);
    if (cache) return cache.values;
    throw error;
  }
}

export async function updateGameConfig(patch: Record<string, unknown>): Promise<GameConfigValues> {
  const data: Partial<GameConfigValues> = {};
  for (const [key, limit] of Object.entries(LIMITS) as [keyof typeof LIMITS, (typeof LIMITS)[keyof typeof LIMITS]][]) {
    const raw = patch[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    const clamped = Math.min(limit.max, Math.max(limit.min, value));
    data[key] = limit.whole ? Math.round(clamped) : clamped;
  }
  if (typeof patch.maintenanceMode === 'boolean') data.maintenanceMode = patch.maintenanceMode;

  const row = await prisma.gameConfig.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton', ...data },
    update: data,
  });
  const values = pick(row);
  cache = { values, expiresAt: Date.now() + CACHE_MS };
  return values;
}
