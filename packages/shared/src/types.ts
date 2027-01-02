/** The pilot as their own browser sees them. Other players only see `publicId`. */
export interface PilotProfile {
  id: string;
  publicId?: string;
  walletAddress?: string | null;
  username: string;
  coins: number;
  xp: number;
  highScore: number;
  /** The paint on the ship, or '' for none. Missing in the answer of an older server, as is `paints`. */
  paint?: string;
  /** The paints this pilot has bought. */
  paints?: string[];
}

export interface ShipLevels {
  shieldLevel: number;
  fuelLevel: number;
}

// ===== Leaderboard and live feed =====

export type LeaderboardPeriod = 'season' | 'weekly' | 'allTime';

/** `id` is the pilot's public id. */
export interface LeaderboardEntry {
  id: string;
  username: string;
  highScore: number;
  xp?: number;
  /** The paint this pilot has on the ship. */
  paint?: string;
}

/** The season that is running. A season is a month in UTC, and its id is written as 202612. */
export interface Season {
  id: number;
  secondsLeft: number;
  lastWinner: { username: string; highScore: number } | null;
}

/** One finished run in the live feed: `highScore` is its score, `xp` what it earned. */
export interface FeedItem {
  id: string;
  username: string;
  xp: number;
  highScore: number;
  /** The season the run counts for. Only in runs that come in live. */
  season?: number;
  at?: string;
  paint?: string;
}

// ===== Game economy / difficulty config (admin-tunable) =====

export interface GameConfig {
  shieldUpgradeBaseCost: number;   // cost = level * base
  fuelUpgradeBaseCost: number;
  minClaimAmount: number;          // minimum coins to withdraw as tokens
  coinToTokenRate: number;         // tokens minted per coin (usually 1)
  difficultySpeedScale: number;    // multiplier on world-speed ramp (1 = default)
  difficultySpawnScale: number;    // multiplier on spawn pressure (1 = default)
  maintenanceMode: boolean;        // when true, gameplay submission is paused
  updatedAt?: string;
}

/** Settings that only the admin panel sees: credits paid out per day without a review. */
export interface AdminConfig extends GameConfig {
  instantPayoutPilot: number;
  instantPayoutTotal: number;
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
  shieldUpgradeBaseCost: 150,
  fuelUpgradeBaseCost: 125,
  minClaimAmount: 100,
  coinToTokenRate: 1,
  difficultySpeedScale: 1,
  difficultySpawnScale: 1,
  maintenanceMode: false,
};

// ===== Admin dashboard DTOs =====

export type UserRole = 'player' | 'admin';
export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'claimed';

export interface AdminUserRow {
  id: string;
  username: string;
  walletAddress?: string | null;
  coins: number;
  xp: number;
  highScore: number;
  role: UserRole;
  banned: boolean;
  /** Every withdrawal of this pilot waits for the admin. */
  reviewClaims: boolean;
  createdAt: string;
  sessionCount?: number;
}

export interface AdminSessionRow {
  id: string;
  userId: string;
  username?: string;
  distance: number;
  score?: number;
  cargoCollected: number;
  coinsEarned: number;
  xpEarned: number;
  createdAt: string;
  suspicious?: boolean;      // heuristic anti-cheat flag
  suspicionReason?: string;
}

export interface AdminClaimRow {
  id: string;
  userId: string;
  username?: string;
  walletAddress: string;
  amount: number;
  nonce: number;
  status: ClaimStatus;
  claimed: boolean;
  signed: boolean;
  note: string;
  createdAt: string;
}

export interface AdminWithdrawals {
  ok: boolean;
  /** Whether withdrawals work, for which contract, and which address signs them. */
  message: string;
}

export interface AdminAnalytics {
  totalUsers: number;
  totalSessions: number;
  activeUsersToday: number;
  activeUsers7d: number;
  runsToday: number;
  coinsInCirculation: number;
  coinsEarnedAllTime: number;
  tokensClaimedAllTime: number;
  pendingClaims: number;
  topScore: number;
  signupsByDay: { date: string; count: number }[];
  runsByDay: { date: string; count: number }[];
}
