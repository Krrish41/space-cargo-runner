import { DEFAULT_GAME_CONFIG, RULES_VERSION, walletLinkMessage } from 'shared';
import type { FeedItem, GameConfig, LeaderboardEntry, LeaderboardPeriod, PilotProfile, Progress, Season, ShipLevels } from 'shared';
import { useStore } from '../store/useStore';
import { api, ApiError, publicApi } from './api';
import { BOARD_SIZE } from './board';
import { followRuns } from './liveRuns';
import { payments } from './payments';
import { setServerTime } from './progress';
import { runQueue } from './runQueue';
import { savedBoards } from './savedBoards';
import { storage } from './storage';
import { tickets } from './tickets';
import type { Ticket } from './tickets';

/**
 * Everything that talks to the server.
 *
 * The free server sleeps when nobody plays and needs a moment to wake up.
 * So nothing here blocks the game: the player starts at once with the profile from
 * the last visit, and finished runs wait in the run queue until they are accepted.
 */

type ServerPilot = PilotProfile & { ship: ShipLevels | null };

interface PilotAnswer {
  user: ServerPilot;
  /** What the pilot has done so far, and the time of the server. Only after a sign-in and a run. */
  progress?: Progress;
  now?: number;
}

interface TicketOffer {
  rules?: number;
  tickets?: Ticket[];
}

/** The paint on the ship, as long as the server has not been told. */
const WEAR_KEY = 'scr:wear';

const RETRY_SECONDS = [5, 10, 20, 40, 60];

let started = false;
let attempt = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let connecting: Promise<void> | null = null;
let flushing: Promise<void> | null = null;

function applyServerPilot({ user: pilot, progress, now }: PilotAnswer): void {
  const { ship, ...user } = pilot;
  if (now) setServerTime(now);
  // What the player has chosen here counts until the server knows it.
  user.paint = storage.get(WEAR_KEY) ?? user.paint;
  storage.set('userId', user.id);
  useStore.getState().applyProfile(user, ship ? { shieldLevel: ship.shieldLevel, fuelLevel: ship.fuelLevel } : undefined, progress);
}

const setWalletNeeded = (walletNeeded: boolean) => {
  storage.set('scr:walletNeeded', String(walletNeeded));
  useStore.setState({ walletNeeded });
};

/** Puts new tickets into the stock. Tickets for newer rules mean that this page is too old. */
function storeTickets(pilot: string | undefined, offer: TicketOffer): void {
  if (!pilot || !offer.tickets) return;
  const rules = offer.rules ?? 1;
  if (rules > RULES_VERSION) useStore.setState({ connection: 'outdated' });
  else tickets.add(pilot, rules, offer.tickets);
}

export function startSession(): void {
  if (started) return;
  started = true;
  window.addEventListener('online', () => void connect());
  // A finished run is sent straight away when the server is up.
  useStore.subscribe((state, previous) => {
    if (state.lastRun && state.lastRun !== previous.lastRun) void flushRuns();
    if (state.gameState === 'PLAYING' && previous.gameState !== 'PLAYING') void refillTickets();
  });
  void connect();
}

/** Signs in and catches up. Tries again by itself until it works. */
export function connect(): Promise<void> {
  connecting ??= signIn().finally(() => {
    connecting = null;
  });
  return connecting;
}

async function signIn(): Promise<void> {
  clearTimeout(retryTimer);
  try {
    // The key in the request says who this is. The id is only for pilots from before keys existed.
    const answer = await api<PilotAnswer & { walletNeeded?: boolean } & TicketOffer>('/api/auth', {
      userId: storage.get('userId') ?? undefined,
      tickets: tickets.missing(useStore.getState().user.publicId ?? ''),
    });
    applyServerPilot(answer);
    if (answer.walletNeeded) setWalletNeeded(true);
    useStore.setState({ connection: 'online' });
    storeTickets(answer.user.publicId, answer);
    void loadConfig();
    void loadFeed();
    void loadRecords();
    void listenToFeed();
    await flushRuns();
    if (runQueue.all().length === 0) attempt = 0;
    void sendWear();
    for (const { hash } of payments.all()) await sendPayment(hash).catch(() => undefined);
  } catch (error) {
    if (error instanceof ApiError && error.status === 426) {
      useStore.setState({ connection: 'outdated' });
      return;
    }
    useStore.setState({ connection: 'offline' });
    scheduleRetry();
  }
}

/** Fills the stock up again once half of it is used. */
async function refillTickets(): Promise<void> {
  const { connection, user } = useStore.getState();
  if (connection !== 'online' || !user.publicId) return;
  const count = tickets.missing(user.publicId);
  if (count < 5) return;
  try {
    storeTickets(user.publicId, await api<TicketOffer>('/api/tickets', { count }));
  } catch {
    // The next run or the next sign-in asks again.
  }
}

function scheduleRetry(): void {
  clearTimeout(retryTimer);
  const seconds = RETRY_SECONDS[Math.min(attempt, RETRY_SECONDS.length - 1)];
  attempt += 1;
  retryTimer = setTimeout(() => void connect(), seconds * 1000);
}

/** Sends the waiting runs, oldest first. Safe to call at any time. */
export function flushRuns(): Promise<void> {
  flushing ??= sendRuns().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function sendRuns(): Promise<void> {
  for (let run = runQueue.all()[0]; run; run = runQueue.all()[0]) {
    if (useStore.getState().connection !== 'online') return;
    try {
      const answer = await api<PilotAnswer>('/api/user/sync', { userId: storage.get('userId'), ...run });
      runQueue.remove(run.runId);
      applyServerPilot(answer);
      void lookForFirstPlace(run.score);
    } catch (error) {
      if (error instanceof ApiError && !error.temporary) {
        // The server will never accept this one, so do not let it block the others.
        console.warn(`Run ${run.runId} was refused: ${error.message}`);
        runQueue.remove(run.runId);
        continue;
      }
      // Status 0 means no answer at all. Otherwise the server is up, but busy or in maintenance.
      if (!(error instanceof ApiError) || error.status === 0) useStore.setState({ connection: 'offline' });
      scheduleRetry();
      return;
    }
  }
}

/** Tells the end screen if the run on it leads the season now. */
async function lookForFirstPlace(score: number): Promise<void> {
  const onScreen = () => {
    const { gameState, lastRun } = useStore.getState();
    return gameState === 'GAME_OVER' && lastRun?.score === score ? lastRun : null;
  };
  if (!onScreen()) return;
  try {
    const { leaderboard: [first] } = await askForBoard('season');
    const run = onScreen();
    const leads = first?.id === useStore.getState().user.publicId && first.highScore === score;
    if (run && leads) useStore.setState({ lastRun: { ...run, firstPlace: true } });
  } catch {
    // The screen is right without it.
  }
}

export async function loadConfig(): Promise<void> {
  try {
    const { config } = await publicApi<{ config: Partial<GameConfig> }>('/api/config');
    useStore.setState({ gameConfig: { ...DEFAULT_GAME_CONFIG, ...config } });
  } catch {
    // The default settings are fine to play with.
  }
}

async function loadFeed(): Promise<void> {
  try {
    const { feed } = await publicApi<{ feed: FeedItem[] }>('/api/feed');
    useStore.setState({ liveFeed: feed });
  } catch {
    // The panel keeps showing what it has.
  }
}

/** The best flights of all time, for the start page. Until they are here it shows those of the last visit. */
async function loadRecords(): Promise<void> {
  try {
    const { leaderboard } = await askForBoard('allTime');
    useStore.setState({ records: savedBoards.set('allTime', leaderboard) });
  } catch {
    // The page keeps showing what it has.
  }
}

let listening = false;
async function listenToFeed(): Promise<void> {
  if (listening) return;
  listening = true;
  try {
    const boardIsOpen = () => useStore.getState().gameState === 'LEADERBOARD';
    await followRuns((run) => {
      const { season, showNewRun } = useStore.getState();
      showNewRun(run);
      if (season && season.id !== run.season && boardIsOpen()) void loadLeaderboard();
    }, () => {
      void loadFeed();
      void loadRecords();
      if (boardIsOpen()) void loadLeaderboard();
    });
  } catch {
    listening = false;
  }
}

async function askForBoard(period: LeaderboardPeriod): Promise<{ leaderboard: LeaderboardEntry[]; season?: Season }> {
  const answer = await publicApi<{ period: string; leaderboard: LeaderboardEntry[]; season?: Season }>(
    `/api/leaderboard?period=${period}&limit=${BOARD_SIZE}`,
  );
  // While an update is rolled out, the old server answers with a board that nobody asked for.
  if (answer.period !== period || !Array.isArray(answer.leaderboard)) throw new Error('The server does not know this board yet');
  return answer;
}

/** Loads a board. Until it has arrived, the screen shows the last one that this browser has seen. */
export async function loadLeaderboard(period: LeaderboardPeriod = useStore.getState().leaderboardPeriod): Promise<void> {
  const { leaderboardPeriod, topRunners } = useStore.getState();
  const fromEarlier = () => {
    const saved = savedBoards.get(period);
    return { topRunners: saved?.leaderboard ?? null, boardFrom: saved?.at ?? null, season: null };
  };
  useStore.setState({
    leaderboardPeriod: period,
    leaderboardError: false,
    ...((period !== leaderboardPeriod || !topRunners) && fromEarlier()),
  });
  try {
    const { leaderboard, season } = await askForBoard(period);
    savedBoards.set(period, leaderboard);
    // Ignore an answer for a tab the player has already left.
    if (useStore.getState().leaderboardPeriod === period) useStore.setState({ topRunners: leaderboard, boardFrom: null, season: season ?? null });
  } catch {
    if (useStore.getState().leaderboardPeriod === period) useStore.setState({ ...fromEarlier(), leaderboardError: true });
  }
}

/** Resolves to an error message, or null when it worked. */
async function pilotAction(path: string, body: Record<string, unknown>): Promise<string | null> {
  if (useStore.getState().connection !== 'online') return 'The server is not reachable yet. Try again in a moment.';
  try {
    // Credits from the last run must be on the server before they can be spent.
    await flushRuns();
    applyServerPilot(await api<PilotAnswer>(path, { userId: storage.get('userId'), ...body }));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : 'Something went wrong. Try again.';
  }
}

export const upgradeShip = (stat: 'shield' | 'fuel') => {
  const { shieldLevel, fuelLevel } = useStore.getState();
  // With the level, pressing again after a lost answer does not buy a second upgrade.
  return pilotAction('/api/ship/upgrade', { stat, level: stat === 'shield' ? shieldLevel : fuelLevel });
};

export const renamePilot = (newName: string) => pilotAction('/api/user/rename', { newName });

/** Links a wallet after the pilot has signed for it. The answer may be the pilot that already owns that wallet. */
export async function linkWallet(address: string, sign: (message: string) => Promise<string>): Promise<string | null> {
  const { user, connection } = useStore.getState();
  if (connection !== 'online') return 'The server is not reachable yet. Try again in a moment.';
  const issuedAt = Date.now();
  let signature: string;
  try {
    signature = await sign(walletLinkMessage(address, user.publicId ?? '', issuedAt));
  } catch (error) {
    const said = String((error as Error | undefined)?.message);
    return /rejected|denied/i.test(said) ? 'You did not sign the link request.' : 'Your wallet could not sign the link request. Open it and try again.';
  }
  const problem = await pilotAction('/api/wallet/bind', { walletAddress: address, issuedAt, signature });
  if (problem) return problem;
  setWalletNeeded(false);
  // The answer can be another pilot, who needs tickets of their own.
  void refillTickets();
  return null;
}

/** Puts a bought paint on the ship, or takes it off with ''. It shows at once, and the server hears of it when it can. */
export function wearPaint(paint: string): void {
  storage.set(WEAR_KEY, paint);
  const { user, applyProfile } = useStore.getState();
  applyProfile({ ...user, paint });
  if (useStore.getState().connection === 'online') void sendWear();
}

async function sendWear(): Promise<void> {
  const paint = storage.get(WEAR_KEY);
  if (paint === null) return;
  try {
    await api('/api/paints/wear', { paint });
  } catch (error) {
    if (!(error instanceof ApiError) || error.temporary) return;
  }
  if (storage.get(WEAR_KEY) === paint) storage.remove(WEAR_KEY);
}

/** Tells the server about a payment. True if the paint is there, false while the network has not confirmed it. */
export async function sendPayment(hash: string): Promise<boolean> {
  try {
    const answer = await api<PilotAnswer & { waiting?: boolean }>('/api/paints/pay', { hash });
    if (answer.waiting) return false;
    storage.remove(WEAR_KEY);
    applyServerPilot(answer);
  } catch (error) {
    // 409: it can still be good for the pilot of another wallet, so it is kept.
    if (error instanceof ApiError && !error.temporary && error.status !== 409) payments.remove(hash);
    throw error;
  }
  payments.remove(hash);
  return true;
}

const following = new Map<string, Promise<string | null>>();

/** Asks the server until the network has confirmed the payment for this paint, also if its box is closed. Resolves to a problem, or null. */
export function followPayment(paint: string): Promise<string | null> {
  let answer = following.get(paint);
  if (!answer) {
    answer = askUntilPaid(paint).finally(() => following.delete(paint));
    following.set(paint, answer);
  }
  return answer;
}

async function askUntilPaid(paint: string): Promise<string | null> {
  for (let payment = payments.underway(paint); payment; payment = payments.underway(paint)) {
    try {
      if (await sendPayment(payment.hash)) return null;
    } catch (error) {
      return error instanceof ApiError && error.status ? error.message : "The server can't be reached. Your payment is saved here and is sent again.";
    }
    await new Promise((done) => setTimeout(done, 2500));
  }
  return null;
}

/** Lets the server look on the chain for payments that nobody has told it about. */
export async function findPayments(): Promise<void> {
  applyServerPilot(await api<PilotAnswer>('/api/paints/find', {}));
}

/** What the achievements need besides the progress. The last answer is kept for a visit without the server. */
export interface Honours {
  /** The best place at the end of a season. 11 stands for every place behind the first ten. */
  bestPlace: number | null;
  withdrawals: number;
}
const HONOURS_KEY = 'scr:honours';
export const savedHonours = (): Honours | null => storage.getJson<Honours>(HONOURS_KEY);
export async function loadHonours(): Promise<Honours> {
  const { bestPlace, withdrawals } = await api<Honours>('/api/records');
  storage.setJson(HONOURS_KEY, { bestPlace, withdrawals });
  return { bestPlace, withdrawals };
}

interface RewardAnswer {
  amount: number;
  remainingCoins: number;
  reissued: boolean;
}
export interface SignedReward extends RewardAnswer {
  review: false;
  tokenAmount: string;
  /** The token contract the signature is for. */
  contract?: string;
  nonce: number;
  signature: string;
}
/** The withdrawal is large, so the admin looks at it before it is signed. */
interface RewardInReview extends RewardAnswer {
  review: true;
}

export interface OpenClaim {
  amount: number;
  status: 'pending' | 'approved';
  /** The moment its credits left the game. */
  createdAt: string;
  /** Missing in the answer of a server from before 2 January 2027, as is `more`. */
  tokenAmount?: string;
  /** How many others wait behind it. */
  more?: number;
}

/** The withdrawal that is not finished yet. A rejected one has given its credits back, so they are updated too. */
export async function loadOpenClaim(): Promise<OpenClaim | null> {
  const { claim, coins } = await api<{ claim: OpenClaim | null; coins: number }>('/api/rewards/open');
  useStore.getState().setCredits(coins);
  return claim;
}

export async function requestReward(amount: number): Promise<SignedReward | RewardInReview> {
  if (useStore.getState().connection !== 'online') throw new ApiError('The server is not reachable yet. Try again in a moment.', 0);
  await flushRuns();
  const reward = await api<SignedReward | RewardInReview>('/api/rewards/sign', { userId: storage.get('userId'), amount });
  useStore.getState().setCredits(reward.remainingCoins);
  return reward;
}
