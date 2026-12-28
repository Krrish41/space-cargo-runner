import { create } from 'zustand';
import { computeScore, computeXp, DEFAULT_GAME_CONFIG, MISSIONS, missionProgress } from 'shared';
import type { FeedItem, GameConfig, LeaderboardEntry, LeaderboardPeriod, MissionId, PilotProfile, RunTotals } from 'shared';
import { newRunId, runQueue } from '../lib/runQueue';
import { storage } from '../lib/storage';

export type GameScreen =
  | 'MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER' | 'SHOP' | 'LEADERBOARD'
  | 'HOW_TO_PLAY' | 'ACHIEVEMENTS' | 'HANGAR' | 'WITHDRAW';

export type PowerUpKind = 'Shield' | 'Magnet' | 'Double Score' | 'Slow Motion';

/** What the player sees about the server: still waking up, reachable, or not reachable. */
export type Connection = 'connecting' | 'online' | 'offline';

export interface RunSummary extends RunTotals {
  score: number;
  bestScore: number;
  unlocked: string[];
  bonuses: string[];
}

interface Achievement {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
}

interface Mission {
  id: MissionId;
  label: string;
  target: number;
  reward: string;
  progress: number;
  completed: boolean;
}

interface ShipSkin {
  id: string;
  name: string;
  color: string;
  unlock: string;
  unlocked: boolean;
}

/** The pilot shown before the server has answered for the first time. */
const NEW_PILOT: PilotProfile = { id: '', username: 'Guest pilot', coins: 0, xp: 0, highScore: 0 };

interface CachedProfile {
  user: PilotProfile;
  shieldLevel: number;
  fuelLevel: number;
}

const PROFILE_KEY = 'scr:profile';
const cached = storage.getJson<CachedProfile>(PROFILE_KEY);

const ACHIEVEMENTS: { id: string; name: string; description: string; reached: (run: RunTotals) => boolean }[] = [
  { id: 'first-haul', name: 'First Haul', description: 'Secure your first cargo crate.', reached: (run) => run.cargoCollected >= 1 },
  { id: 'five-hundred', name: 'Void Sprinter', description: 'Travel 500 meters in a run.', reached: (run) => run.distance >= 500 },
  { id: 'cargo-chain', name: 'Cargo Chain', description: 'Collect 10 cargo items in one run.', reached: (run) => run.cargoCollected >= 10 },
  { id: 'survivor', name: 'Cold Nerves', description: 'Survive for 60 seconds.', reached: (run) => run.timeSurvived >= 60 },
];

const SKINS: { id: string; name: string; color: string; unlock: string; reached: (run: RunTotals) => boolean }[] = [
  { id: 'standard', name: 'Standard Courier', color: '#00ffcc', unlock: 'Unlocked', reached: () => true },
  { id: 'magenta', name: 'Pulse Runner', color: '#ff00ff', unlock: 'Reach 500m', reached: (run) => run.distance >= 500 },
  { id: 'gold', name: 'Aureate Hauler', color: '#ffd166', unlock: 'Collect 10 cargo in one run', reached: (run) => run.cargoCollected >= 10 },
  { id: 'ace', name: 'Void Ace', color: '#ff4444', unlock: 'Survive 90s in one run', reached: (run) => run.timeSurvived >= 90 },
];

export interface GameState {
  user: PilotProfile;
  connection: Connection;
  gameConfig: GameConfig;
  liveFeed: FeedItem[];
  topRunners: LeaderboardEntry[] | null;
  leaderboardPeriod: LeaderboardPeriod;
  leaderboardError: boolean;

  gameState: GameScreen;
  distance: number;
  coinsCollected: number;
  cargoCollected: number;
  timeSurvived: number;
  health: number;
  maxHealth: number;
  shieldLevel: number;
  fuel: number;
  maxFuel: number;
  fuelLevel: number;
  activePowerUp: { type: PowerUpKind; secondsLeft: number } | null;
  failureReason: string | null;
  lastRun: RunSummary | null;

  soundEnabled: boolean;
  musicEnabled: boolean;
  selectedSkinId: string;
  achievements: Achievement[];
  missions: Mission[];
  shipSkins: ShipSkin[];

  setGameState: (state: GameScreen) => void;
  startRun: () => void;
  togglePause: () => void;
  setProgress: (distance: number, timeSurvived: number) => void;
  setActivePowerUp: (powerUp: GameState['activePowerUp']) => void;
  collect: (coins: number, cargo: number) => void;
  damageShip: (amount: number, reason: string) => void;
  drainFuel: (amount: number, reason?: string) => void;
  replenishFuel: (amount: number) => void;
  finishRun: (distance: number, timeSurvived: number) => void;

  applyProfile: (user: PilotProfile, levels?: { shieldLevel: number; fuelLevel: number }) => void;
  pushToLiveFeed: (item: FeedItem) => void;
  toggleSound: () => void;
  toggleMusic: () => void;
  selectSkin: (skinId: string) => void;
}

export const useStore = create<GameState>((set, get) => ({
  user: cached?.user ?? NEW_PILOT,
  connection: 'connecting',
  gameConfig: { ...DEFAULT_GAME_CONFIG },
  liveFeed: [],
  topRunners: null,
  leaderboardPeriod: 'allTime',
  leaderboardError: false,

  gameState: 'MENU',
  distance: 0,
  coinsCollected: 0,
  cargoCollected: 0,
  timeSurvived: 0,
  health: (cached?.shieldLevel ?? 1) * 100,
  maxHealth: (cached?.shieldLevel ?? 1) * 100,
  shieldLevel: cached?.shieldLevel ?? 1,
  fuel: (cached?.fuelLevel ?? 1) * 100,
  maxFuel: (cached?.fuelLevel ?? 1) * 100,
  fuelLevel: cached?.fuelLevel ?? 1,
  activePowerUp: null,
  failureReason: null,
  lastRun: null,

  soundEnabled: storage.get('soundEnabled') !== 'false',
  musicEnabled: storage.get('musicEnabled') !== 'false',
  selectedSkinId: storage.get('selectedSkinId') || 'standard',
  achievements: ACHIEVEMENTS.map(({ id, name, description }) => ({
    id, name, description, unlocked: storage.get(`achievement:${id}`) === 'true',
  })),
  missions: MISSIONS.map(({ id, label, target, reward }) => {
    const completed = storage.get(`mission:${id}`) === 'true';
    return { id, label, target, reward, completed, progress: completed ? target : 0 };
  }),
  shipSkins: SKINS.map(({ id, name, color, unlock }) => ({
    id, name, color, unlock, unlocked: id === 'standard' || storage.get(`skin:${id}`) === 'true',
  })),

  setGameState: (gameState) => set({ gameState }),

  startRun: () => set((state) => ({
    gameState: 'PLAYING',
    distance: 0,
    coinsCollected: 0,
    cargoCollected: 0,
    timeSurvived: 0,
    lastRun: null,
    failureReason: null,
    activePowerUp: null,
    maxHealth: state.shieldLevel * 100,
    health: state.shieldLevel * 100,
    maxFuel: state.fuelLevel * 100,
    fuel: state.fuelLevel * 100,
  })),

  togglePause: () => {
    const { gameState } = get();
    if (gameState === 'PLAYING') set({ gameState: 'PAUSED' });
    else if (gameState === 'PAUSED') set({ gameState: 'PLAYING' });
  },

  setProgress: (distance, timeSurvived) => {
    const state = get();
    if (state.distance !== distance || state.timeSurvived !== timeSurvived) set({ distance, timeSurvived });
  },

  // Called every frame, so it only writes when the text on screen would change.
  setActivePowerUp: (powerUp) => {
    const current = get().activePowerUp;
    if (current?.type === powerUp?.type && current?.secondsLeft === powerUp?.secondsLeft) return;
    set({ activePowerUp: powerUp });
  },

  collect: (coins, cargo) => set((state) => ({
    coinsCollected: state.coinsCollected + coins,
    cargoCollected: state.cargoCollected + cargo,
  })),

  damageShip: (amount, reason) => set((state) => {
    if (state.gameState !== 'PLAYING') return state;
    const health = Math.max(0, state.health - amount);
    return health > 0 ? { health } : { health, gameState: 'GAME_OVER', failureReason: reason };
  }),

  drainFuel: (amount, reason = 'REASON: FUEL DEPLETED') => set((state) => {
    if (state.gameState !== 'PLAYING') return state;
    const fuel = Math.max(0, state.fuel - amount);
    return fuel > 0 ? { fuel } : { fuel, gameState: 'GAME_OVER', failureReason: reason };
  }),

  replenishFuel: (amount) => set((state) => (
    state.gameState === 'PLAYING' ? { fuel: Math.min(state.maxFuel, state.fuel + amount) } : state
  )),

  finishRun: (distance, timeSurvived) => {
    const state = get();
    const run: RunTotals = {
      distance,
      timeSurvived,
      coins: state.coinsCollected,
      cargoCollected: state.cargoCollected,
    };
    const score = computeScore(run);
    const unlocked: string[] = [];

    const achievements = state.achievements.map((achievement) => {
      if (achievement.unlocked || !ACHIEVEMENTS.find((rule) => rule.id === achievement.id)?.reached(run)) return achievement;
      storage.set(`achievement:${achievement.id}`, 'true');
      unlocked.push(achievement.name);
      return { ...achievement, unlocked: true };
    });

    const shipSkins = state.shipSkins.map((skin) => {
      if (skin.unlocked || !SKINS.find((rule) => rule.id === skin.id)?.reached(run)) return skin;
      storage.set(`skin:${skin.id}`, 'true');
      unlocked.push(`${skin.name} skin`);
      return { ...skin, unlocked: true };
    });

    let bonusCoins = 0;
    let bonusXp = 0;
    const bonuses: string[] = [];
    const missions = state.missions.map((mission) => {
      if (mission.completed) return mission;
      const progress = Math.max(mission.progress, missionProgress(mission.id, run));
      if (progress < mission.target) return { ...mission, progress };
      const rule = MISSIONS.find((item) => item.id === mission.id);
      storage.set(`mission:${mission.id}`, 'true');
      bonusCoins += rule?.bonusCoins ?? 0;
      bonusXp += rule?.bonusXp ?? 0;
      bonuses.push(`${mission.label}: ${mission.reward}`);
      return { ...mission, progress: mission.target, completed: true };
    });

    // Kept on this device until the server confirms it, so a sleeping server loses nothing.
    const xp = computeXp(score);
    runQueue.add({ ...run, runId: newRunId(), score, xp, bonusCoins, bonusXp });

    const user = {
      ...state.user,
      coins: state.user.coins + run.coins + bonusCoins,
      xp: state.user.xp + xp + bonusXp,
      highScore: Math.max(state.user.highScore, score),
    };
    storage.setJson(PROFILE_KEY, { user, shieldLevel: state.shieldLevel, fuelLevel: state.fuelLevel } satisfies CachedProfile);

    set({
      gameState: 'GAME_OVER',
      distance,
      timeSurvived,
      activePowerUp: null,
      achievements,
      shipSkins,
      missions,
      user,
      lastRun: { ...run, score, bestScore: user.highScore, unlocked, bonuses },
    });
  },

  // Server values, plus whatever this device still has to send.
  applyProfile: (serverUser, levels) => {
    const state = get();
    const user = { ...serverUser };
    for (const run of runQueue.all()) {
      user.coins += run.coins + run.bonusCoins;
      user.xp += run.xp + run.bonusXp;
      user.highScore = Math.max(user.highScore, run.score);
    }
    const { shieldLevel, fuelLevel } = levels ?? state;
    storage.setJson(PROFILE_KEY, { user, shieldLevel, fuelLevel } satisfies CachedProfile);

    const inRun = state.gameState === 'PLAYING' || state.gameState === 'PAUSED';
    set({
      user,
      shieldLevel,
      fuelLevel,
      // During a run the bars stay as they are; startRun picks up the new levels.
      ...(inRun ? {} : {
        maxHealth: shieldLevel * 100,
        health: shieldLevel * 100,
        maxFuel: fuelLevel * 100,
        fuel: fuelLevel * 100,
      }),
    });
  },

  pushToLiveFeed: (item) => set((state) => ({ liveFeed: [item, ...state.liveFeed].slice(0, 8) })),

  toggleSound: () => {
    const soundEnabled = !get().soundEnabled;
    storage.set('soundEnabled', String(soundEnabled));
    set({ soundEnabled });
  },

  toggleMusic: () => {
    const musicEnabled = !get().musicEnabled;
    storage.set('musicEnabled', String(musicEnabled));
    set({ musicEnabled });
  },

  selectSkin: (skinId) => {
    if (!get().shipSkins.find((skin) => skin.id === skinId)?.unlocked) return;
    storage.set('selectedSkinId', skinId);
    set({ selectedSkinId: skinId });
  },
}));

/** Score of the run in progress. */
export const selectScore = (state: GameState): number => computeScore({
  distance: state.distance,
  coins: state.coinsCollected,
  cargoCollected: state.cargoCollected,
  timeSurvived: state.timeSurvived,
});
