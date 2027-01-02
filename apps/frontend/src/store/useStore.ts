import { create } from 'zustand';
import { computeScore, computeXp, DEFAULT_GAME_CONFIG, MISSIONS, missionProgress } from 'shared';
import type { FeedItem, GameConfig, LeaderboardEntry, LeaderboardPeriod, MissionId, PilotProfile, PowerUpKind, RunTotals, Season } from 'shared';
import { withRun } from '../lib/board';
import { runQueue } from '../lib/runQueue';
import type { FlightRecord } from '../lib/runQueue';
import { savedBoards } from '../lib/savedBoards';
import type { SavedBoard } from '../lib/savedBoards';
import { storage } from '../lib/storage';

export type GameScreen =
  | 'MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER' | 'SHOP' | 'LEADERBOARD'
  | 'HOW_TO_PLAY' | 'ACHIEVEMENTS' | 'HANGAR' | 'WITHDRAW';

/** What the player sees about the server. `outdated` means that this page is older than the server. */
export type Connection = 'connecting' | 'online' | 'offline' | 'outdated';

/** A run as the game scene hands it over when it ends. */
export interface FinishedRun {
  totals: RunTotals;
  failure: string;
  record: FlightRecord;
  /** False for a practice run, which gives no credits and is not sent to the server. */
  counts: boolean;
}

/** The numbers of the run in progress that the HUD shows. */
export type RunStatus = Pick<
  GameState,
  'distance' | 'timeSurvived' | 'coinsCollected' | 'cargoCollected' | 'health' | 'fuel' | 'activePowerUp'
>;

export interface RunSummary extends RunTotals {
  practice: boolean;
  score: number;
  bestScore: number;
  /** Better than every run before it. False for the first run, which has nothing to beat. */
  newBest: boolean;
  /** Whether it leads the season. Only the server knows that, so it comes a moment later. */
  firstPlace?: boolean;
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
  /** The best single run so far. Runs do not add up. */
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
const NEW_PILOT: PilotProfile = { id: '', username: 'New pilot', coins: 0, xp: 0, highScore: 0 };

interface CachedProfile {
  user: PilotProfile;
  shieldLevel: number;
  fuelLevel: number;
}

const PROFILE_KEY = 'scr:profile';
/** The profile of the last visit, or null if there is none or it is damaged. The server then sends it again. */
function readCachedProfile(): CachedProfile | null {
  const saved = storage.getJson<CachedProfile>(PROFILE_KEY);
  const { username, coins, xp, highScore } = saved?.user ?? {};
  const numbers = [coins, xp, highScore, saved?.shieldLevel, saved?.fuelLevel];
  return typeof username === 'string' && numbers.every(Number.isFinite) ? saved : null;
}
const cached = readCachedProfile();

const ACHIEVEMENTS: { id: string; name: string; description: string; reached: (run: RunTotals) => boolean }[] = [
  { id: 'first-haul', name: 'First Haul', description: 'Secure your first cargo crate.', reached: (run) => run.cargoCollected >= 1 },
  { id: 'five-hundred', name: 'Void Sprinter', description: 'Travel 500 meters in a run.', reached: (run) => run.distance >= 500 },
  { id: 'cargo-chain', name: 'Cargo Chain', description: 'Collect 10 cargo items in one run.', reached: (run) => run.cargoCollected >= 10 },
  { id: 'survivor', name: 'Cold Nerves', description: 'Survive for 60 seconds.', reached: (run) => run.timeSurvived >= 60 },
];

const SKINS: { id: string; name: string; color: string; unlock: string; reached: (run: RunTotals) => boolean }[] = [
  { id: 'standard', name: 'Standard Courier', color: '#00ffcc', unlock: 'Unlocked', reached: () => true },
  { id: 'magenta', name: 'Pulse Runner', color: '#ff00ff', unlock: '500m in one run', reached: (run) => run.distance >= 500 },
  { id: 'gold', name: 'Aureate Hauler', color: '#ffd166', unlock: '10 cargo in one run', reached: (run) => run.cargoCollected >= 10 },
  { id: 'ace', name: 'Void Ace', color: '#ff4444', unlock: '90s in one run', reached: (run) => run.timeSurvived >= 90 },
];

export interface GameState {
  user: PilotProfile;
  connection: Connection;
  /** The pilot of this browser belongs to a wallet, which has to be connected to get it back. */
  walletNeeded: boolean;
  gameConfig: GameConfig;
  liveFeed: FeedItem[];
  /** The best flights of all time, for the start page. */
  records: SavedBoard | null;
  topRunners: LeaderboardEntry[] | null;
  /** When the board on the screen was loaded, if it is one from an earlier visit. */
  boardFrom: string | null;
  leaderboardPeriod: LeaderboardPeriod;
  leaderboardError: boolean;
  /** The season of the board that is shown, or null on the other boards. */
  season: Season | null;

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
  /** The paint that the hangar shows on the ship before it is bought. */
  paintPreview: string | null;
  achievements: Achievement[];
  missions: Mission[];
  shipSkins: ShipSkin[];

  setGameState: (state: GameScreen) => void;
  startRun: () => void;
  togglePause: () => void;
  showStatus: (status: RunStatus) => void;
  finishRun: (run: FinishedRun) => void;

  applyProfile: (user: PilotProfile, levels?: { shieldLevel: number; fuelLevel: number }) => void;
  /** The balance on the server. Runs that are not sent yet come on top. */
  setCredits: (onServer: number) => void;
  /** A run that somebody has just finished: for the live feed and the open leaderboard. */
  showNewRun: (run: FeedItem) => void;
  toggleSound: () => void;
  toggleMusic: () => void;
  selectSkin: (skinId: string) => void;
}

export const useStore = create<GameState>((set, get) => ({
  user: cached?.user ?? NEW_PILOT,
  connection: 'connecting',
  walletNeeded: storage.get('scr:walletNeeded') === 'true',
  gameConfig: { ...DEFAULT_GAME_CONFIG },
  liveFeed: [],
  records: savedBoards.get('allTime'),
  topRunners: null,
  boardFrom: null,
  leaderboardPeriod: 'season',
  leaderboardError: false,
  season: null,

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
  paintPreview: null,
  achievements: ACHIEVEMENTS.map(({ id, name, description }) => ({
    id, name, description, unlocked: storage.get(`achievement:${id}`) === 'true',
  })),
  missions: MISSIONS.map(({ id, label, target, reward }) => {
    const completed = storage.get(`mission:${id}`) === 'true';
    const best = Number(storage.get(`missionBest:${id}`));
    // A damaged number counts as none.
    return { id, label, target, reward, completed, progress: completed ? target : best > 0 && best < target ? best : 0 };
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

  // One write for everything, and none at all when the HUD would look the same.
  showStatus: (status) => {
    const state = get();
    const { activePowerUp: now } = state;
    const next = status.activePowerUp;
    const samePowerUp = now?.type === next?.type && now?.secondsLeft === next?.secondsLeft;
    const change = samePowerUp ? { ...status, activePowerUp: now } : status;
    if (Object.entries(change).some(([key, value]) => state[key as keyof RunStatus] !== value)) set(change);
  },

  finishRun: ({ totals: run, failure, record, counts }) => {
    const state = get();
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
      if (mission.completed || !counts) return mission;
      const progress = Math.max(mission.progress, missionProgress(mission.id, run));
      if (progress < mission.target) {
        storage.set(`missionBest:${mission.id}`, String(progress));
        return { ...mission, progress };
      }
      const rule = MISSIONS.find((item) => item.id === mission.id);
      storage.set(`mission:${mission.id}`, 'true');
      bonusCoins += rule?.bonusCoins ?? 0;
      bonusXp += rule?.bonusXp ?? 0;
      bonuses.push(`${mission.label}: ${mission.reward}`);
      return { ...mission, progress: mission.target, completed: true };
    });

    // Kept on this device until the server confirms it, so a sleeping server loses nothing.
    let { user } = state;
    if (counts) {
      const xp = computeXp(score);
      runQueue.add({ ...record, ...run, score, xp, bonusCoins, bonusXp });
      user = {
        ...user,
        coins: user.coins + run.coins + bonusCoins,
        xp: user.xp + xp + bonusXp,
        highScore: Math.max(user.highScore, score),
      };
      storage.setJson(PROFILE_KEY, { user, shieldLevel: state.shieldLevel, fuelLevel: state.fuelLevel } satisfies CachedProfile);
    }

    set({
      gameState: 'GAME_OVER',
      failureReason: failure,
      distance: run.distance,
      timeSurvived: run.timeSurvived,
      activePowerUp: null,
      achievements,
      shipSkins,
      missions,
      user,
      lastRun: {
        ...run,
        score,
        bestScore: Math.max(user.highScore, score),
        newBest: counts && state.user.highScore > 0 && score > state.user.highScore,
        unlocked,
        bonuses,
        practice: !counts,
      },
    });
  },

  // Server values, plus whatever this device still has to send.
  setCredits: (onServer) => {
    const { user: old, shieldLevel, fuelLevel } = get();
    const waiting = runQueue.all().reduce((sum, run) => sum + run.coins + run.bonusCoins, 0);
    const user = { ...old, coins: onServer + waiting };
    storage.setJson(PROFILE_KEY, { user, shieldLevel, fuelLevel } satisfies CachedProfile);
    set({ user });
  },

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

  showNewRun: (run) => set(({ liveFeed, records, topRunners, season }) => ({
    liveFeed: [run, ...liveFeed].slice(0, 8),
    records: records && { ...records, leaderboard: withRun(records.leaderboard, run) },
    // The first run of a new season does not belong on the board of the old one.
    ...(topRunners && (!season || season.id === run.season) && { topRunners: withRun(topRunners, run) }),
  })),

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
