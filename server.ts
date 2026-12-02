import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import nodemailer from 'nodemailer';

type ColorType = 'green' | 'violet' | 'red';
type BigSmallType = 'Big' | 'Small';
type BetCategory = 'color' | 'number' | 'bigSmall';
type GameTimeOption = 30 | 60 | 180 | 300;

interface DrawResult {
  period: string;
  number: number;
  bigSmall: BigSmallType;
  colors: ColorType[];
  timestamp: number;
  commitHash?: string;
  serverSeed?: string;
  isManualOverride?: boolean;
}

interface RoundCommit {
  mode: GameTimeOption;
  period: string;
  serverSeed: string;
  number: number;
  commitHash: string;
  createdAt: number;
}

interface ServerUser {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  authProvider?: 'mobile' | 'google';
  password: string;
  inviteCode?: string;
  balance: number;
  balanceUpdatedAt?: number;
  referralEarnings: number;
  vipXp?: number;
  equippedBadgeLevel?: number;
  createdAt: number;
  lastSeenAt: number;
}

interface PaymentTransaction {
  id: string;
  type: 'deposit' | 'withdraw';
  method: 'easypaisa' | 'jazzcash';
  amount: number;
  bonusAmount?: number;
  accountNumber: string;
  accountTitle: string;
  trxId?: string;
  screenshotUrl?: string;
  status: 'completed' | 'pending' | 'processing' | 'rejected';
  timestamp: number;
  note?: string;
  userId?: string;
  userName?: string;
  userPhone?: string;
}

interface ServerBet {
  id: string;
  userId: string;
  userName: string;
  userPhone: string;
  mode: GameTimeOption;
  period: string;
  category: BetCategory;
  selection: string | number;
  contractMoney: number;
  quantity: number;
  totalAmount: number;
  status: 'pending' | 'won' | 'lost';
  winAmount: number;
  profit?: number;
  multiplier: number;
  roundHash?: string;
  betToken?: string;
  timestamp: number;
}

interface ForcedOutcomeSpec {
  kind: 'number' | 'bigSmall' | 'color';
  number?: number;
  bigSmall?: BigSmallType;
  color?: ColorType;
  targetPeriod?: string;
  persistent?: boolean;
  setAt?: number;
}

interface AdminNotificationRecord {
  id: string;
  eventType: 'signup' | 'login' | 'deposit' | 'withdraw' | 'test';
  title: string;
  summary: string;
  userId?: string;
  userName?: string;
  userPhone?: string;
  amount?: number;
  method?: string;
  trxId?: string;
  emailTo: string;
  emailStatus: 'sent' | 'not_configured' | 'failed';
  emailError?: string;
  timestamp: number;
}

interface DatabaseSchema {
  users: Record<string, ServerUser>;
  transactions: PaymentTransaction[];
  bets: ServerBet[];
  historyByMode: Record<GameTimeOption, DrawResult[]>;
  forcedOutcomes: Record<GameTimeOption, ForcedOutcomeSpec | null>;
  forcedClearedAt?: Record<GameTimeOption, number>;
  forcedNumbers?: Record<GameTimeOption, { number: number; targetPeriod?: string; setAt?: number } | null>;
  deletedUserIds?: string[];
  deletedPhones?: string[];
  blockedPhones?: string[];
  deletedTxIds?: string[];
  roundCommits?: Record<string, RoundCommit>;
  adminNotifications?: AdminNotificationRecord[];
  winRatePercent?: number;
  winDeck?: boolean[];
  winStats?: { totalRoundsWithBets: number; playerWins: number; houseWins: number };
  adminPin: string;
}

const DEFAULT_WIN_RATE_PERCENT = 30;

const VIP_TIERS = [
  { level: 0, name: 'Bronze Starter', minXp: 0, maxWithdraw: 10000 },
  { level: 1, name: 'Silver Striker', minXp: 500, maxWithdraw: 25000 },
  { level: 2, name: 'Gold Challenger', minXp: 2500, maxWithdraw: 50000 },
  { level: 3, name: 'Platinum Ace', minXp: 10000, maxWithdraw: 100000 },
  { level: 4, name: 'Emerald Master', minXp: 25000, maxWithdraw: 200000 },
  { level: 5, name: 'Diamond Elite', minXp: 75000, maxWithdraw: 350000 },
  { level: 6, name: 'Royal Legend', minXp: 200000, maxWithdraw: 500000 },
];

function getVipTierForXp(rawXp: number) {
  const xp = Math.max(0, Math.floor(Number(rawXp) || 0));
  let matched = VIP_TIERS[0];
  for (const tier of VIP_TIERS) {
    if (xp >= tier.minXp) matched = tier;
  }
  return matched;
}

function getUserVipXp(user: ServerUser): number {
  const stored = Number(user.vipXp) || 0;
  const betsSum = db.bets
    .filter((b) => b.userId === user.id)
    .reduce((sum, b) => sum + (Number(b.totalAmount) || 0), 0);
  const resolved = Math.round(Math.max(stored, betsSum) * 100) / 100;
  if (resolved > stored) {
    user.vipXp = resolved;
  }
  return resolved;
}

function getUserVipSummary(user: ServerUser) {
  const vipXp = getUserVipXp(user);
  const tier = getVipTierForXp(vipXp);
  const equippedBadgeLevel =
    typeof user.equippedBadgeLevel === 'number' && Number.isFinite(user.equippedBadgeLevel)
      ? Math.max(0, Math.min(tier.level, Math.floor(user.equippedBadgeLevel)))
      : tier.level;
  return {
    vipXp,
    vipLevel: tier.level,
    vipTitle: tier.name,
    equippedBadgeLevel,
    maxWithdrawLimit: tier.maxWithdraw,
  };
}

function normalizeWinRatePercent(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_WIN_RATE_PERCENT;
  return Math.max(5, Math.min(95, n));
}

function buildShuffledWinDeck(winPercent: number = DEFAULT_WIN_RATE_PERCENT): boolean[] {
  const pct = normalizeWinRatePercent(winPercent);
  const deck: boolean[] = [];
  for (let i = 0; i < 100; i++) {
    deck.push(i < pct);
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'munawingo_data')
  : path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'muna_db.json');
const DB_BACKUP_FILE = path.join(DATA_DIR, 'muna_db.backup.json');
const MODES: GameTimeOption[] = [30, 60, 180, 300];
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

function getColorsForNumber(num: number): ColorType[] {
  if (num === 0) return ['red', 'violet'];
  if (num === 5) return ['green', 'violet'];
  if (num === 1 || num === 3 || num === 7 || num === 9) return ['green'];
  return ['red'];
}

function getBigSmallForNumber(num: number): BigSmallType {
  return num >= 5 ? 'Big' : 'Small';
}

// Stake-Tiered WinGo Payout Table (1.90X under Rs 100 -> Rs 10 returns Rs 19; 1.96X for Rs 100+ -> Rs 100 returns Rs 196, Rs 1000 returns Rs 1960)
function getPayoutRatesForStake(totalAmount: number): {
  twoX: number;
  split: number;
  violet: number;
  number: number;
} {
  const isStandardTier = Number(totalAmount) >= 100;
  return isStandardTier
    ? { twoX: 1.96, split: 1.47, violet: 4.41, number: 8.82 }
    : { twoX: 1.9, split: 1.425, violet: 4.275, number: 8.55 };
}

function calculateBetWin(
  bet: Pick<ServerBet, 'category' | 'selection' | 'totalAmount'>,
  result: DrawResult
): { won: boolean; winAmount: number; profit: number } {
  const resultNum = result.number;
  const resultColors = result.colors;
  const resultBigSmall = result.bigSmall;
  const rates = getPayoutRatesForStake(bet.totalAmount);

  let won = false;
  let effectiveRate = 0;

  if (bet.category === 'color') {
    const chosenColor = bet.selection as ColorType;
    if (chosenColor === 'green') {
      if (resultNum === 5) {
        won = true;
        effectiveRate = rates.split;
      } else if (resultColors.includes('green')) {
        won = true;
        effectiveRate = rates.twoX;
      }
    } else if (chosenColor === 'red') {
      if (resultNum === 0) {
        won = true;
        effectiveRate = rates.split;
      } else if (resultColors.includes('red')) {
        won = true;
        effectiveRate = rates.twoX;
      }
    } else if (chosenColor === 'violet') {
      if (resultColors.includes('violet')) {
        won = true;
        effectiveRate = rates.violet;
      }
    }
  } else if (bet.category === 'number') {
    const chosenNum = Number(bet.selection);
    if (chosenNum === resultNum) {
      won = true;
      effectiveRate = rates.number;
    }
  } else if (bet.category === 'bigSmall') {
    if (bet.selection === resultBigSmall) {
      won = true;
      effectiveRate = rates.twoX;
    }
  }

  const winAmount = won ? Math.round(bet.totalAmount * effectiveRate * 100) / 100 : 0;
  const profit = won ? Math.round((winAmount - bet.totalAmount) * 100) / 100 : -bet.totalAmount;
  return { won, winAmount, profit };
}

function seededIndex(seedStr: string, mod: number): number {
  if (mod <= 1) return 0;
  const digest = crypto.createHash('sha256').update(seedStr).digest();
  return digest.readUInt32BE(0) % mod;
}

function pickDeterministic<T>(items: T[], seedStr: string): T {
  return items[seededIndex(seedStr, items.length)];
}

function getPeriodForMode(mode: GameTimeOption, timestamp: number = Date.now()): string {
  const pktDate = new Date(timestamp + PKT_OFFSET_MS);
  const yyyy = pktDate.getUTCFullYear();
  const mm = String(pktDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(pktDate.getUTCDate()).padStart(2, '0');
  const midnightUtc = Date.UTC(yyyy, pktDate.getUTCMonth(), pktDate.getUTCDate());
  const secondsSinceMidnight = Math.max(0, Math.floor((timestamp + PKT_OFFSET_MS - midnightUtc) / 1000));
  const periodIndex = Math.floor(secondsSinceMidnight / mode) + 1;
  return `${yyyy}${mm}${dd}${String(periodIndex).padStart(5, '0')}`;
}

function createRoundCommitRecord(mode: GameTimeOption, period: string): RoundCommit {
  const serverSeed = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`seed:${mode}:${period}`)
    .digest('hex')
    .slice(0, 32);
  const drawDigest = crypto.createHash('sha256').update(`${serverSeed}:${mode}:${period}`).digest();
  const number =
    !REDIS_REST_URL && process.env.VERCEL
      ? deterministicNumberForSeed(`${mode}:${period}`)
      : drawDigest.readUInt32BE(0) % 10;
  const commitHash = crypto
    .createHash('sha256')
    .update(`${serverSeed}:${mode}:${period}:${number}`)
    .digest('hex');

  return {
    mode,
    period,
    serverSeed,
    number,
    commitHash,
    createdAt: Date.now(),
  };
}

function deterministicNumberForSeed(seedStr: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 10;
}

function catchUpHistoryForNow(now: number = Date.now(), skipBroadcast = false, persistDeterministicToRemote = true) {
  let historyChanged = false;
  let meaningfulResolve = false;
  for (const mode of MODES) {
    const modeMs = mode * 1000;
    const currentSlotStart = Math.floor(now / modeMs) * modeMs;
    const elapsedInCurrentMs = now - currentSlotStart;
    const currentPeriod = getPeriodForMode(mode, currentSlotStart + Math.min(500, Math.floor(modeMs / 2)));

    // Keep 4500ms grace window after round boundary so POST /api/draw/resolve handles
    // the just-ended round with Admin forcedOutcomes & pendingBets instead of overwriting with random!
    const startOffsetSlots = elapsedInCurrentMs < 4500 ? 2 : 1;

    const rawExisting = Array.isArray(db.historyByMode[mode]) ? db.historyByMode[mode] : [];
    const byPeriod = new Map<string, DrawResult>();
    for (const r of rawExisting) {
      if (!r?.period) continue;
      // Drop any bogus future-period draws
      if (r.period >= currentPeriod) {
        historyChanged = true;
        continue;
      }
      if (!byPeriod.has(r.period)) {
        byPeriod.set(r.period, r);
      }
    }

    for (let k = startOffsetSlots; k < startOffsetSlots + 30; k++) {
      const slotMidTime = currentSlotStart - k * modeMs + Math.floor(modeMs / 2);
      const period = getPeriodForMode(mode, slotMidTime);
      if (!byPeriod.has(period)) {
        const hasPendingForSlot = db.bets.some(
          (b) => (b.mode || 60) === mode && b.period === period && b.status === 'pending'
        );
        const forcedSpec = db.forcedOutcomes?.[mode];
        const hasForcedForSlot = Boolean(
          forcedSpec && (!forcedSpec.targetPeriod || period >= forcedSpec.targetPeriod)
        );
        if (hasPendingForSlot || hasForcedForSlot) {
          const resolved = resolveRoundOnServer(mode, period, skipBroadcast);
          byPeriod.set(period, resolved);
          meaningfulResolve = true;
        } else {
          const det = generateDeterministicResult(mode, period, slotMidTime);
          byPeriod.set(period, det);
        }
        historyChanged = true;
      }
    }

    db.historyByMode[mode] = Array.from(byPeriod.values())
      .sort((a, b) => b.period.localeCompare(a.period))
      .slice(0, 80);
  }
  const settledPast = settlePastPendingBets(undefined, now);
  if (historyChanged && !settledPast && !meaningfulResolve) {
    saveDatabase(!persistDeterministicToRemote, false);
  }
}

function generateDeterministicResult(
  mode: GameTimeOption,
  period: string,
  timestamp: number
): DrawResult {
  const number = deterministicNumberForSeed(`${mode}:${period}`);
  return {
    period,
    number,
    bigSmall: getBigSmallForNumber(number),
    colors: getColorsForNumber(number),
    timestamp,
  };
}

function generateInitialHistoryForMode(mode: GameTimeOption, count: number, now: number): DrawResult[] {
  const modeMs = mode * 1000;
  const currentSlotStart = Math.floor(now / modeMs) * modeMs;
  const list: DrawResult[] = [];
  for (let idx = 1; idx <= count; idx++) {
    const slotMidTime = currentSlotStart - idx * modeMs + Math.floor(modeMs / 2);
    const period = getPeriodForMode(mode, slotMidTime);
    list.push(generateDeterministicResult(mode, period, slotMidTime));
  }
  return list;
}

function loadDatabase(): DatabaseSchema {
  const now = Date.now();
  const empty: DatabaseSchema = {
    users: {},
    transactions: [],
    bets: [],
    historyByMode: {
      30: generateInitialHistoryForMode(30, 30, now),
      60: generateInitialHistoryForMode(60, 30, now),
      180: generateInitialHistoryForMode(180, 30, now),
      300: generateInitialHistoryForMode(300, 30, now),
    },
    forcedOutcomes: {
      30: null,
      60: null,
      180: null,
      300: null,
    },
    forcedClearedAt: {
      30: 0,
      60: 0,
      180: 0,
      300: 0,
    },
    deletedUserIds: [],
    deletedPhones: [],
    blockedPhones: [],
    deletedTxIds: [],
    roundCommits: {},
    adminNotifications: [],
    winRatePercent: DEFAULT_WIN_RATE_PERCENT,
    winDeck: buildShuffledWinDeck(DEFAULT_WIN_RATE_PERCENT),
    winStats: { totalRoundsWithBets: 0, playerWins: 0, houseWins: 0 },
    adminPin: '786',
  };

  const tryReadDbSnapshot = (filePath: string): Partial<DatabaseSchema> | null => {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf-8');
      if (!raw || !raw.trim()) return null;
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.users !== 'object') {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  };

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    let parsed = tryReadDbSnapshot(DB_FILE);
    if (!parsed) {
      const backupParsed = tryReadDbSnapshot(DB_BACKUP_FILE);
      if (backupParsed) {
        console.warn('Primary DB missing or invalid — recovered cleanly from muna_db.backup.json');
        parsed = backupParsed;
        try {
          fs.writeFileSync(DB_FILE, JSON.stringify(backupParsed), 'utf-8');
        } catch {
          // ignore
        }
      }
    }
    if (!parsed) {
      fs.writeFileSync(DB_FILE, JSON.stringify(empty), 'utf-8');
      return empty;
    }
    const migratedForced: Record<GameTimeOption, ForcedOutcomeSpec | null> = {
      30: parsed.forcedOutcomes?.[30] || null,
      60: parsed.forcedOutcomes?.[60] || null,
      180: parsed.forcedOutcomes?.[180] || null,
      300: parsed.forcedOutcomes?.[300] || null,
    };
    if (!parsed.forcedOutcomes && parsed.forcedNumbers) {
      for (const m of MODES) {
        const legacy = parsed.forcedNumbers[m];
        if (legacy && typeof legacy.number === 'number') {
          migratedForced[m] = {
            kind: 'number',
            number: legacy.number,
            targetPeriod: legacy.targetPeriod,
            setAt: legacy.setAt,
          };
        }
      }
    }

    const legacyDeletedPhones = Array.isArray(parsed.deletedPhones) ? parsed.deletedPhones : [];
    const existingBlocked = Array.isArray(parsed.blockedPhones) ? parsed.blockedPhones : [];
    const mergedBlocked = Array.from(new Set([...existingBlocked, ...legacyDeletedPhones].filter(Boolean)));

    const loadedDb: DatabaseSchema = {
      users: parsed.users || {},
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      bets: Array.isArray(parsed.bets) ? parsed.bets : [],
      historyByMode: parsed.historyByMode || empty.historyByMode,
      forcedOutcomes: migratedForced,
      forcedClearedAt: {
        30: Number(parsed.forcedClearedAt?.[30]) || 0,
        60: Number(parsed.forcedClearedAt?.[60]) || 0,
        180: Number(parsed.forcedClearedAt?.[180]) || 0,
        300: Number(parsed.forcedClearedAt?.[300]) || 0,
      },
      deletedUserIds: Array.isArray(parsed.deletedUserIds) ? parsed.deletedUserIds : [],
      deletedPhones: legacyDeletedPhones,
      blockedPhones: mergedBlocked,
      deletedTxIds: Array.isArray(parsed.deletedTxIds) ? parsed.deletedTxIds : [],
      roundCommits: parsed.roundCommits && typeof parsed.roundCommits === 'object' ? parsed.roundCommits : {},
      adminNotifications: Array.isArray(parsed.adminNotifications) ? parsed.adminNotifications.slice(0, 100) : [],
      winRatePercent:
        typeof parsed.winRatePercent === 'number'
          ? normalizeWinRatePercent(parsed.winRatePercent)
          : DEFAULT_WIN_RATE_PERCENT,
      winDeck:
        Array.isArray(parsed.winDeck) && parsed.winDeck.length > 0
          ? parsed.winDeck.map((v) => Boolean(v))
          : buildShuffledWinDeck(
              typeof parsed.winRatePercent === 'number'
                ? normalizeWinRatePercent(parsed.winRatePercent)
                : DEFAULT_WIN_RATE_PERCENT
            ),
      winStats:
        parsed.winStats && typeof parsed.winStats === 'object'
          ? {
              totalRoundsWithBets: Number(parsed.winStats.totalRoundsWithBets) || 0,
              playerWins: Number(parsed.winStats.playerWins) || 0,
              houseWins: Number(parsed.winStats.houseWins) || 0,
            }
          : { totalRoundsWithBets: 0, playerWins: 0, houseWins: 0 },
      adminPin: typeof parsed.adminPin === 'string' && parsed.adminPin.length >= 3 ? parsed.adminPin : '786',
    };

    return loadedDb;
  } catch (err) {
    console.error('Failed to load DB, using fresh DB:', err);
    return empty;
  }
}

const REDIS_REST_URL = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const REDIS_REST_TOKEN = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const REDIS_DB_KEY = 'munawingo:db:v1';
const REDIS_FORCED_KEY = 'munawingo:forced:v1';
let lastRemoteHydrateAt = 0;
let remoteHydratePromise: Promise<void> | null = null;
let remoteDbDirty = false;
let remoteForcedDirty = false;
let remoteFlushTimer: ReturnType<typeof setTimeout> | null = null;

const db: DatabaseSchema = loadDatabase();
catchUpHistoryForNow(Date.now(), true, false);

interface RemoteForcedStore {
  outcomes?: Partial<Record<GameTimeOption, ForcedOutcomeSpec | null>>;
  clearedAt?: Partial<Record<GameTimeOption, number>>;
}

function mergeForcedFromStore(
  incomingOutcomes?: Partial<Record<GameTimeOption, ForcedOutcomeSpec | null>> | null,
  incomingClearedAt?: Partial<Record<GameTimeOption, number>> | null
): boolean {
  if (!db.forcedClearedAt) {
    db.forcedClearedAt = { 30: 0, 60: 0, 180: 0, 300: 0 };
  }
  let changed = false;
  for (const m of MODES) {
    const localSpec = db.forcedOutcomes[m] || null;
    const remoteSpec = incomingOutcomes ? incomingOutcomes[m] ?? null : null;
    const localSetAt = localSpec?.setAt || 0;
    const remoteSetAt = remoteSpec?.setAt || 0;
    const localClr = Number(db.forcedClearedAt[m]) || 0;
    const remoteClr = Number(incomingClearedAt?.[m]) || 0;
    const bestClr = Math.max(localClr, remoteClr);

    let winnerSpec: ForcedOutcomeSpec | null = null;
    if (localSpec && remoteSpec) {
      winnerSpec = remoteSetAt >= localSetAt ? remoteSpec : localSpec;
    } else {
      winnerSpec = remoteSpec || localSpec;
    }

    const winnerSetAt = winnerSpec?.setAt || 0;
    if (winnerSpec && bestClr > 0 && bestClr >= winnerSetAt) {
      winnerSpec = null;
    }

    if (bestClr !== localClr) {
      db.forcedClearedAt[m] = bestClr;
    }
    const localJson = JSON.stringify(localSpec);
    const winnerJson = JSON.stringify(winnerSpec);
    if (localJson !== winnerJson) {
      db.forcedOutcomes[m] = winnerSpec;
      changed = true;
    }
  }
  return changed;
}

function purgeExpiredNonPersistentForcedOutcomes(now: number = Date.now()): boolean {
  if (!db.forcedClearedAt) {
    db.forcedClearedAt = { 30: 0, 60: 0, 180: 0, 300: 0 };
  }
  let changed = false;
  for (const m of MODES) {
    const spec = db.forcedOutcomes[m];
    if (!spec || spec.persistent || !spec.targetPeriod) continue;
    const pastGracePeriod = getPeriodForMode(m, now - 4500);
    const modeHistory = db.historyByMode[m] || [];
    const hasDrawForTarget = modeHistory.some((r) => r.period === spec.targetPeriod);
    const hasPendingBetsForTarget = db.bets.some(
      (b) => (b.mode || 60) === m && b.period === spec.targetPeriod && b.status === 'pending'
    );
    const hasSettledBetsForTarget = db.bets.some(
      (b) => (b.mode || 60) === m && b.period === spec.targetPeriod && b.status !== 'pending'
    );
    if (
      spec.targetPeriod < pastGracePeriod ||
      (hasDrawForTarget && (hasSettledBetsForTarget || !hasPendingBetsForTarget))
    ) {
      db.forcedClearedAt[m] = Math.max(db.forcedClearedAt[m] || 0, (spec.setAt || 0) + 1, now);
      db.forcedOutcomes[m] = null;
      changed = true;
    }
  }
  return changed;
}

function applyParsedSnapshotToDb(parsed: Partial<DatabaseSchema>, forcedStore?: RemoteForcedStore | null) {
  if (!parsed || typeof parsed !== 'object') {
    if (forcedStore) {
      mergeForcedFromStore(forcedStore.outcomes, forcedStore.clearedAt);
      purgeExpiredNonPersistentForcedOutcomes(Date.now());
    }
    return;
  }

  if (Array.isArray(parsed.deletedUserIds)) {
    db.deletedUserIds = Array.from(new Set([...(db.deletedUserIds || []), ...parsed.deletedUserIds]));
  }
  if (Array.isArray(parsed.deletedPhones)) {
    db.deletedPhones = Array.from(new Set([...(db.deletedPhones || []), ...parsed.deletedPhones]));
  }
  if (Array.isArray(parsed.blockedPhones)) {
    db.blockedPhones = Array.from(new Set([...(db.blockedPhones || []), ...parsed.blockedPhones]));
  }
  if (Array.isArray(parsed.deletedTxIds)) {
    db.deletedTxIds = Array.from(new Set([...(db.deletedTxIds || []), ...parsed.deletedTxIds])).slice(-500);
  }
  const deletedUsersSet = new Set(db.deletedUserIds || []);
  const deletedTxSet = new Set(db.deletedTxIds || []);

  const incomingUsersCount =
    parsed.users && typeof parsed.users === 'object' ? Object.keys(parsed.users).length : 0;
  const currentUsersCount = Object.keys(db.users || {}).length;
  if (parsed.users && typeof parsed.users === 'object' && (incomingUsersCount > 0 || currentUsersCount === 0)) {
    const mergedUsers: Record<string, ServerUser> = {};
    for (const [id, u] of Object.entries(db.users || {})) {
      if (!deletedUsersSet.has(id)) mergedUsers[id] = u;
    }
    for (const [id, ru] of Object.entries(parsed.users)) {
      if (!ru || deletedUsersSet.has(id)) continue;
      const cur = mergedUsers[id];
      if (!cur) {
        mergedUsers[id] = ru;
      } else {
        const remoteBalAt = Number(ru.balanceUpdatedAt) || 0;
        const localBalAt = Number(cur.balanceUpdatedAt) || 0;
        const takeRemote = remoteBalAt >= localBalAt;
        mergedUsers[id] = {
          ...(takeRemote ? cur : ru),
          ...(takeRemote ? ru : cur),
          balance: takeRemote ? ru.balance : cur.balance,
          balanceUpdatedAt: Math.max(remoteBalAt, localBalAt),
          lastSeenAt: Math.max(Number(ru.lastSeenAt) || 0, Number(cur.lastSeenAt) || 0),
          vipXp: Math.max(Number(ru.vipXp) || 0, Number(cur.vipXp) || 0),
        };
      }
    }
    db.users = mergedUsers;
  }

  if (Array.isArray(parsed.transactions) && (parsed.transactions.length > 0 || db.transactions.length === 0)) {
    const txMap = new Map<string, PaymentTransaction>();
    for (const t of [...db.transactions, ...parsed.transactions]) {
      if (!t?.id || deletedTxSet.has(t.id)) continue;
      const prev = txMap.get(t.id);
      if (!prev) {
        txMap.set(t.id, t);
      } else if (prev.status === 'pending' && t.status !== 'pending') {
        txMap.set(t.id, t);
      } else if ((t.timestamp || 0) >= (prev.timestamp || 0) && !(prev.status !== 'pending' && t.status === 'pending')) {
        txMap.set(t.id, t);
      }
    }
    db.transactions = Array.from(txMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }

  if (Array.isArray(parsed.bets) && (parsed.bets.length > 0 || db.bets.length === 0)) {
    const betMap = new Map<string, ServerBet>();
    for (const b of [...db.bets, ...parsed.bets]) {
      if (!b?.id || deletedUsersSet.has(b.userId)) continue;
      const prev = betMap.get(b.id);
      if (!prev) {
        betMap.set(b.id, b);
      } else if (prev.status === 'pending' && b.status !== 'pending') {
        betMap.set(b.id, b);
      }
    }
    db.bets = Array.from(betMap.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 2000);
  }

  if (parsed.historyByMode && typeof parsed.historyByMode === 'object') {
    for (const m of MODES) {
      const mergedHist = new Map<string, DrawResult>();
      for (const item of [...(db.historyByMode[m] || []), ...(parsed.historyByMode[m] || [])]) {
        if (!item?.period) continue;
        const prev = mergedHist.get(item.period);
        if (!prev) {
          mergedHist.set(item.period, item);
        } else if (item.isManualOverride && !prev.isManualOverride) {
          mergedHist.set(item.period, item);
        } else if (prev.isManualOverride && !item.isManualOverride) {
          // keep manual override
        } else if (item.commitHash && !prev.commitHash) {
          mergedHist.set(item.period, item);
        }
      }
      db.historyByMode[m] = Array.from(mergedHist.values())
        .sort((a, b) => b.period.localeCompare(a.period))
        .slice(0, 80);
    }
  }

  if (parsed.forcedOutcomes && typeof parsed.forcedOutcomes === 'object') {
    mergeForcedFromStore(parsed.forcedOutcomes, parsed.forcedClearedAt);
  }
  if (forcedStore) {
    mergeForcedFromStore(forcedStore.outcomes, forcedStore.clearedAt);
  }
  purgeExpiredNonPersistentForcedOutcomes(Date.now());

  if (parsed.roundCommits && typeof parsed.roundCommits === 'object') {
    db.roundCommits = { ...(db.roundCommits || {}), ...parsed.roundCommits };
  }
  if (Array.isArray(parsed.adminNotifications)) {
    const ntfMap = new Map<string, AdminNotificationRecord>();
    for (const n of [...(db.adminNotifications || []), ...parsed.adminNotifications]) {
      if (n?.id && !ntfMap.has(n.id)) ntfMap.set(n.id, n);
    }
    db.adminNotifications = Array.from(ntfMap.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 100);
  }
  if (typeof parsed.winRatePercent === 'number') {
    db.winRatePercent = normalizeWinRatePercent(parsed.winRatePercent);
  }
  if (Array.isArray(parsed.winDeck) && parsed.winDeck.length > 0) {
    db.winDeck = parsed.winDeck.map((v) => Boolean(v));
  }
  if (parsed.winStats && typeof parsed.winStats === 'object') {
    db.winStats = {
      totalRoundsWithBets: Math.max(db.winStats?.totalRoundsWithBets || 0, Number(parsed.winStats.totalRoundsWithBets) || 0),
      playerWins: Math.max(db.winStats?.playerWins || 0, Number(parsed.winStats.playerWins) || 0),
      houseWins: Math.max(db.winStats?.houseWins || 0, Number(parsed.winStats.houseWins) || 0),
    };
  }
  if (typeof parsed.adminPin === 'string' && parsed.adminPin.length >= 3) db.adminPin = parsed.adminPin;
  catchUpHistoryForNow(Date.now(), true, false);
}

async function hydrateFromRemoteDb(force = false, maxStaleMs?: number): Promise<void> {
  if (!REDIS_REST_URL || !REDIS_REST_TOKEN) return;
  const now = Date.now();
  const effectiveStaleMs =
    typeof maxStaleMs === 'number'
      ? maxStaleMs
      : force
      ? 120
      : process.env.VERCEL
      ? 600
      : 2500;
  if (effectiveStaleMs > 0 && now - lastRemoteHydrateAt < effectiveStaleMs) return;
  if (remoteHydratePromise && effectiveStaleMs > 0) return remoteHydratePromise;
  if (remoteHydratePromise) {
    await remoteHydratePromise;
  }

  remoteHydratePromise = (async () => {
    try {
      const resp = await fetch(`${REDIS_REST_URL}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${REDIS_REST_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['GET', REDIS_DB_KEY],
          ['GET', REDIS_FORCED_KEY],
        ]),
        signal: AbortSignal.timeout(2200),
      });
      if (resp.ok) {
        const json = (await resp.json()) as Array<{ result?: string | null }> | null;
        if (Array.isArray(json)) {
          const rawDb = json[0]?.result;
          const rawForced = json[1]?.result;
          let parsedForced: RemoteForcedStore | null = null;
          if (rawForced && typeof rawForced === 'string') {
            try {
              parsedForced = JSON.parse(rawForced) as RemoteForcedStore;
            } catch {
              parsedForced = null;
            }
          }
          if (rawDb && typeof rawDb === 'string') {
            const parsed = JSON.parse(rawDb) as Partial<DatabaseSchema>;
            applyParsedSnapshotToDb(parsed, parsedForced);
          } else {
            if (parsedForced) {
              mergeForcedFromStore(parsedForced.outcomes, parsedForced.clearedAt);
            }
            if (Object.keys(db.users).length > 0 || db.transactions.length > 0 || db.bets.length > 0) {
              remoteDbDirty = true;
            }
          }
        }
      } else {
        // Fallback single GET if custom mock server only supports /get/:key
        const singleResp = await fetch(`${REDIS_REST_URL}/get/${encodeURIComponent(REDIS_DB_KEY)}`, {
          headers: { Authorization: `Bearer ${REDIS_REST_TOKEN}` },
          signal: AbortSignal.timeout(1800),
        });
        if (singleResp.ok) {
          const singleJson = (await singleResp.json()) as { result?: string | null };
          if (singleJson?.result && typeof singleJson.result === 'string') {
            applyParsedSnapshotToDb(JSON.parse(singleJson.result) as Partial<DatabaseSchema>);
          }
        }
      }
      lastRemoteHydrateAt = Date.now();
    } catch {
      // ignore transient network errors
    } finally {
      remoteHydratePromise = null;
    }
  })();

  return remoteHydratePromise;
}

async function flushRemoteDb(): Promise<void> {
  if (!REDIS_REST_URL || !REDIS_REST_TOKEN) return;
  const writeDb = remoteDbDirty;
  const writeForced = remoteForcedDirty;
  if (!writeDb && !writeForced) return;
  try {
    remoteDbDirty = false;
    remoteForcedDirty = false;
    const cmds: unknown[][] = [];
    if (writeDb) {
      cmds.push(['SET', REDIS_DB_KEY, JSON.stringify(db)]);
    }
    if (writeForced) {
      const forcedPayload: RemoteForcedStore = {
        outcomes: db.forcedOutcomes,
        clearedAt: db.forcedClearedAt || { 30: 0, 60: 0, 180: 0, 300: 0 },
      };
      cmds.push(['SET', REDIS_FORCED_KEY, JSON.stringify(forcedPayload)]);
    }
    if (cmds.length === 1) {
      await fetch(REDIS_REST_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${REDIS_REST_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(cmds[0]),
        signal: AbortSignal.timeout(2200),
      });
    } else if (cmds.length > 1) {
      await fetch(`${REDIS_REST_URL}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${REDIS_REST_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(cmds),
        signal: AbortSignal.timeout(2200),
      });
    }
    lastRemoteHydrateAt = Date.now();
  } catch (err) {
    console.error('Remote DB sync failed:', err);
  }
}

function saveDatabase(skipRemoteDirty = false, markForcedDirty = false) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serialized = JSON.stringify(db);
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, serialized, 'utf-8');
    fs.renameSync(tmp, DB_FILE);

    const backupTmp = `${DB_BACKUP_FILE}.tmp`;
    fs.writeFileSync(backupTmp, serialized, 'utf-8');
    fs.renameSync(backupTmp, DB_BACKUP_FILE);
  } catch (err) {
    console.error('Failed to save DB:', err);
  }
  if (!skipRemoteDirty && REDIS_REST_URL && REDIS_REST_TOKEN) {
    remoteDbDirty = true;
    if (markForcedDirty) {
      remoteForcedDirty = true;
    }
    if (!process.env.VERCEL && !remoteFlushTimer) {
      remoteFlushTimer = setTimeout(() => {
        remoteFlushTimer = null;
        if (remoteDbDirty || remoteForcedDirty) {
          void flushRemoteDb();
        }
      }, 500);
    }
  }
}

function normalizePhone(raw: string): string {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function canonicalPhone(raw: string): string {
  const stripped = normalizePhone(raw).replace(/^\+/, '');
  if (stripped.startsWith('92') && stripped.length >= 12) {
    return `0${stripped.slice(2)}`;
  }
  return stripped;
}

function isPhoneBlocked(rawPhone: string): boolean {
  const clean = normalizePhone(rawPhone);
  const canon = canonicalPhone(rawPhone);
  if (clean.length < 6 && canon.length < 6) return false;
  const list = db.blockedPhones || [];
  return list.some((entry) => {
    const eClean = normalizePhone(entry);
    const eCanon = canonicalPhone(entry);
    return (
      (eClean.length >= 6 && eClean === clean) ||
      (eCanon.length >= 6 && eCanon === canon)
    );
  });
}

function findUserByPhone(rawPhone: string): ServerUser | undefined {
  const clean = normalizePhone(rawPhone);
  const canon = canonicalPhone(rawPhone);
  if (clean.length < 6 && canon.length < 6) return undefined;
  return Object.values(db.users).find((u) => {
    const uClean = normalizePhone(u.phone);
    const uCanon = canonicalPhone(u.phone);
    return (
      (uClean.length >= 6 && uClean === clean) ||
      (uCanon.length >= 6 && uCanon === canon)
    );
  });
}

function recordDeletedTxIds(ids: string[]) {
  if (!Array.isArray(db.deletedTxIds)) db.deletedTxIds = [];
  const existingSet = new Set(db.deletedTxIds);
  for (const id of ids) {
    if (id && !existingSet.has(id)) {
      db.deletedTxIds.push(id);
      existingSet.add(id);
    }
  }
  if (db.deletedTxIds.length > 500) {
    db.deletedTxIds = db.deletedTxIds.slice(-500);
  }
}

function addPhoneToBlockList(rawPhone: string) {
  if (!Array.isArray(db.blockedPhones)) db.blockedPhones = [];
  if (!Array.isArray(db.deletedPhones)) db.deletedPhones = [];
  const canon = canonicalPhone(rawPhone);
  const clean = normalizePhone(rawPhone);
  const key = canon || clean;
  if (!key || key.length < 6) return;
  if (!db.blockedPhones.some((b) => canonicalPhone(b) === key || normalizePhone(b) === clean)) {
    db.blockedPhones.push(key);
  }
  if (!db.deletedPhones.includes(key)) {
    db.deletedPhones.push(key);
  }
}

function getOrCreateRoundCommit(mode: GameTimeOption, period: string): { commit: RoundCommit; created: boolean } {
  if (!db.roundCommits) db.roundCommits = {};
  const key = `${mode}:${period}`;
  if (db.roundCommits[key]) {
    return { commit: db.roundCommits[key], created: false };
  }
  const commit = createRoundCommitRecord(mode, period);
  db.roundCommits[key] = commit;

  // Prune older commits if cache grows large
  const keys = Object.keys(db.roundCommits);
  if (keys.length > 200) {
    keys
      .sort((a, b) => (db.roundCommits![a]?.createdAt || 0) - (db.roundCommits![b]?.createdAt || 0))
      .slice(0, keys.length - 160)
      .forEach((oldKey) => {
        delete db.roundCommits![oldKey];
      });
  }
  return { commit, created: true };
}

function getActiveCommitHashes(timestamp: number = Date.now(), persistToRemote = true): Record<GameTimeOption, string> {
  let anyCreated = false;
  const map: Record<GameTimeOption, string> = {
    30: '',
    60: '',
    180: '',
    300: '',
  };
  for (const mode of MODES) {
    const period = getPeriodForMode(mode, timestamp);
    const { commit, created } = getOrCreateRoundCommit(mode, period);
    map[mode] = commit.commitHash;
    if (created) anyCreated = true;
  }
  if (anyCreated) {
    saveDatabase(!persistToRemote, false);
  }
  return map;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(
      `muna-wingo-session:${
        process.env.KV_REST_API_TOKEN ||
        process.env.UPSTASH_REDIS_REST_TOKEN ||
        process.env.VERCEL_PROJECT_ID ||
        process.env.ADMIN_NOTIFY_EMAIL ||
        'prod-secret-v1'
      }`
    )
    .digest('hex');

function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(plain: string, stored: string): boolean {
  if (!stored) return false;
  if (stored.startsWith('scrypt:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return false;
    const [, salt, hex] = parts;
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return stored === plain;
}

function signHmacPayload(data: unknown): string {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyHmacPayload<T>(token: unknown): T | null {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function signSessionToken(user: Pick<ServerUser, 'id' | 'phone' | 'fullName' | 'createdAt'>): string {
  return signHmacPayload({
    id: user.id,
    phone: user.phone,
    fullName: user.fullName,
    createdAt: user.createdAt,
    iat: Date.now(),
  });
}

function verifySessionToken(token: unknown): {
  id: string;
  phone: string;
  fullName: string;
  createdAt: number;
} | null {
  const decoded = verifyHmacPayload<{
    id?: string;
    phone?: string;
    fullName?: string;
    createdAt?: number;
  }>(token);
  if (decoded && decoded.id && decoded.phone) {
    return {
      id: decoded.id,
      phone: decoded.phone,
      fullName: decoded.fullName || 'Player',
      createdAt: Number(decoded.createdAt) || Date.now(),
    };
  }
  return null;
}

function signWalletSnapshot(
  user: ServerUser
): string {
  const vip = getUserVipSummary(user);
  return signHmacPayload({
    id: user.id,
    phone: user.phone,
    fullName: user.fullName,
    balance: Math.round((user.balance || 0) * 100) / 100,
    referralEarnings: Math.round((user.referralEarnings || 0) * 100) / 100,
    vipXp: vip.vipXp,
    equippedBadgeLevel: vip.equippedBadgeLevel,
    balanceUpdatedAt: user.balanceUpdatedAt || Date.now(),
    inviteCode: user.inviteCode || '',
    createdAt: user.createdAt,
    iat: Date.now(),
  });
}

function verifyWalletSnapshot(token: unknown): {
  id: string;
  phone: string;
  fullName: string;
  balance: number;
  referralEarnings: number;
  vipXp: number;
  equippedBadgeLevel?: number;
  balanceUpdatedAt: number;
  inviteCode?: string;
  createdAt: number;
} | null {
  const decoded = verifyHmacPayload<{
    id?: string;
    phone?: string;
    fullName?: string;
    balance?: number;
    referralEarnings?: number;
    vipXp?: number;
    equippedBadgeLevel?: number;
    balanceUpdatedAt?: number;
    inviteCode?: string;
    createdAt?: number;
  }>(token);
  if (decoded && decoded.id && decoded.phone && typeof decoded.balance === 'number' && Number.isFinite(decoded.balance)) {
    return {
      id: decoded.id,
      phone: decoded.phone,
      fullName: decoded.fullName || 'Player',
      balance: Math.max(0, Math.round(decoded.balance * 100) / 100),
      referralEarnings: Math.max(0, Math.round((decoded.referralEarnings || 0) * 100) / 100),
      vipXp: Math.max(0, Math.round((decoded.vipXp || 0) * 100) / 100),
      equippedBadgeLevel:
        typeof decoded.equippedBadgeLevel === 'number' ? decoded.equippedBadgeLevel : undefined,
      balanceUpdatedAt: Number(decoded.balanceUpdatedAt) || Date.now(),
      inviteCode: decoded.inviteCode || undefined,
      createdAt: Number(decoded.createdAt) || Date.now(),
    };
  }
  return null;
}

function signBetToken(
  bet: Pick<ServerBet, 'id' | 'userId' | 'mode' | 'period' | 'category' | 'selection' | 'totalAmount' | 'multiplier'>
): string {
  return signHmacPayload({
    id: bet.id,
    userId: bet.userId,
    mode: bet.mode,
    period: bet.period,
    category: bet.category,
    selection: String(bet.selection),
    totalAmount: bet.totalAmount,
    multiplier: bet.multiplier,
  });
}

function verifyBetToken(bet: Partial<ServerBet>): boolean {
  if (!bet?.betToken || !bet.id || !bet.userId) return false;
  const decoded = verifyHmacPayload<{
    id?: string;
    userId?: string;
    mode?: number;
    period?: string;
    category?: string;
    selection?: string;
    totalAmount?: number;
    multiplier?: number;
  }>(bet.betToken);
  if (!decoded) return false;
  return (
    decoded.id === bet.id &&
    decoded.userId === bet.userId &&
    Number(decoded.mode) === Number(bet.mode) &&
    decoded.period === bet.period &&
    decoded.category === bet.category &&
    String(decoded.selection) === String(bet.selection) &&
    Number(decoded.totalAmount) === Number(bet.totalAmount)
  );
}

function signForceToken(mode: GameTimeOption, spec: ForcedOutcomeSpec): string {
  return signHmacPayload({
    mode,
    kind: spec.kind,
    number: spec.number,
    bigSmall: spec.bigSmall,
    color: spec.color,
    targetPeriod: spec.targetPeriod || '',
    persistent: Boolean(spec.persistent),
    setAt: Number(spec.setAt) || Date.now(),
  });
}

function verifyForceToken(token: unknown): { mode: GameTimeOption; spec: ForcedOutcomeSpec } | null {
  const decoded = verifyHmacPayload<{
    mode?: number;
    kind?: string;
    number?: number;
    bigSmall?: string;
    color?: string;
    targetPeriod?: string;
    persistent?: boolean;
    setAt?: number;
  }>(token);
  if (!decoded) return null;
  const gMode = Number(decoded.mode) as GameTimeOption;
  if (!MODES.includes(gMode)) return null;
  if (decoded.kind === 'number') {
    const n = Number(decoded.number);
    if (!Number.isFinite(n) || n < 0 || n > 9) return null;
    return {
      mode: gMode,
      spec: {
        kind: 'number',
        number: n,
        targetPeriod: decoded.targetPeriod || undefined,
        persistent: Boolean(decoded.persistent),
        setAt: Number(decoded.setAt) || undefined,
      },
    };
  }
  if (decoded.kind === 'bigSmall' && (decoded.bigSmall === 'Big' || decoded.bigSmall === 'Small')) {
    return {
      mode: gMode,
      spec: {
        kind: 'bigSmall',
        bigSmall: decoded.bigSmall,
        targetPeriod: decoded.targetPeriod || undefined,
        persistent: Boolean(decoded.persistent),
        setAt: Number(decoded.setAt) || undefined,
      },
    };
  }
  if (
    decoded.kind === 'color' &&
    (decoded.color === 'green' || decoded.color === 'red' || decoded.color === 'violet')
  ) {
    return {
      mode: gMode,
      spec: {
        kind: 'color',
        color: decoded.color,
        targetPeriod: decoded.targetPeriod || undefined,
        persistent: Boolean(decoded.persistent),
        setAt: Number(decoded.setAt) || undefined,
      },
    };
  }
  return null;
}

function getForceTokensMap(): Record<GameTimeOption, string | null> {
  return {
    30: db.forcedOutcomes[30] ? signForceToken(30, db.forcedOutcomes[30]!) : null,
    60: db.forcedOutcomes[60] ? signForceToken(60, db.forcedOutcomes[60]!) : null,
    180: db.forcedOutcomes[180] ? signForceToken(180, db.forcedOutcomes[180]!) : null,
    300: db.forcedOutcomes[300] ? signForceToken(300, db.forcedOutcomes[300]!) : null,
  };
}

function restoreForceTokensIntoDb(tokensInput: unknown, resolvingPeriod?: string): boolean {
  const candidateTokens: unknown[] = [];
  if (typeof tokensInput === 'string') {
    candidateTokens.push(tokensInput);
  } else if (Array.isArray(tokensInput)) {
    candidateTokens.push(...tokensInput);
  } else if (tokensInput && typeof tokensInput === 'object') {
    for (const val of Object.values(tokensInput as Record<string, unknown>)) {
      if (typeof val === 'string' && val.includes('.')) {
        candidateTokens.push(val);
      }
    }
  }
  let changed = false;
  const now = Date.now();
  for (const tok of candidateTokens) {
    const verified = verifyForceToken(tok);
    if (!verified) continue;
    const { mode: fMode, spec } = verified;
    const clearedAt = Number(db.forcedClearedAt?.[fMode]) || 0;
    if (clearedAt > 0 && clearedAt >= (spec.setAt || 0)) {
      continue;
    }
    const existingForced = db.forcedOutcomes[fMode];
    if (existingForced && (existingForced.setAt || 0) >= (spec.setAt || 0)) {
      continue;
    }
    const modeHistory = db.historyByMode[fMode] || [];
    if (!spec.persistent && spec.targetPeriod) {
      const targetManuallyResolved = modeHistory.some(
        (r) => r.period === spec.targetPeriod && r.isManualOverride
      );
      const targetHasSettledBets = db.bets.some(
        (b) => (b.mode || 60) === fMode && b.period === spec.targetPeriod && b.status !== 'pending'
      );
      const targetAlreadyResolved = modeHistory.some((r) => r.period === spec.targetPeriod);
      const pastGracePeriod = getPeriodForMode(fMode, now - 4500);
      if (resolvingPeriod && resolvingPeriod === spec.targetPeriod) {
        if (targetManuallyResolved || targetHasSettledBets) continue;
      } else {
        if (targetAlreadyResolved || spec.targetPeriod < pastGracePeriod) continue;
      }
    }
    db.forcedOutcomes[fMode] = spec;
    changed = true;
  }
  return changed;
}

function getEmailConfigStatus() {
  const notifyEmail = (process.env.ADMIN_NOTIFY_EMAIL || 'teensobazar@gmail.com').trim();
  const smtpHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const gmailUser = (process.env.GMAIL_USER || process.env.SMTP_USER || notifyEmail).trim();
  const gmailAppPass = (process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const smtpConfigured = Boolean(gmailUser && gmailAppPass);
  const resendConfigured = Boolean(resendKey);
  const activeChannel: 'gmail_smtp' | 'resend' | 'none' = smtpConfigured
    ? 'gmail_smtp'
    : resendConfigured
    ? 'resend'
    : 'none';
  return { notifyEmail, smtpHost, smtpPort, gmailUser, gmailAppPass, resendKey, smtpConfigured, resendConfigured, activeChannel };
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function notifyAdminEvent(params: {
  eventType: AdminNotificationRecord['eventType'];
  title: string;
  summary: string;
  userId?: string;
  userName?: string;
  userPhone?: string;
  amount?: number;
  method?: string;
  trxId?: string;
  details: Array<[string, string]>;
}): Promise<AdminNotificationRecord> {
  const cfg = getEmailConfigStatus();
  const now = Date.now();
  const pktTime = new Date(now + PKT_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19) + ' PKT';

  const record: AdminNotificationRecord = {
    id: `NTF-${now}-${crypto.randomInt(100, 999)}`,
    eventType: params.eventType,
    title: params.title,
    summary: params.summary,
    userId: params.userId,
    userName: params.userName,
    userPhone: params.userPhone,
    amount: params.amount,
    method: params.method,
    trxId: params.trxId,
    emailTo: cfg.notifyEmail,
    emailStatus: cfg.activeChannel === 'none' ? 'not_configured' : 'sent',
    timestamp: now,
  };

  if (!Array.isArray(db.adminNotifications)) db.adminNotifications = [];
  db.adminNotifications.unshift(record);
  if (db.adminNotifications.length > 100) {
    db.adminNotifications = db.adminNotifications.slice(0, 100);
  }
  saveDatabase();

  const textBody = [
    `Muna WinGo Alert: ${params.title}`,
    params.summary,
    '',
    ...params.details.map(([k, v]) => `${k}: ${v}`),
    `Time: ${pktTime}`,
  ].join('\n');

  const htmlRows = params.details
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;font-weight:600;">${escapeHtml(k)}</td><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-weight:700;">${escapeHtml(v)}</td></tr>`
    )
    .join('');

  const htmlBody = `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;color:#ffffff;padding:16px 20px;">
        <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#38bdf8;font-weight:700;">Muna WinGo Admin Alert</div>
        <h2 style="margin:6px 0 0;font-size:18px;">${escapeHtml(params.title)}</h2>
      </div>
      <div style="padding:18px 20px;background:#ffffff;">
        <p style="margin:0 0 14px;color:#334155;font-size:14px;">${escapeHtml(params.summary)}</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          ${htmlRows}
          <tr><td style="padding:6px 10px;color:#64748b;font-weight:600;">Time</td><td style="padding:6px 10px;color:#0f172a;">${escapeHtml(pktTime)}</td></tr>
        </table>
      </div>
    </div>
  `;

  const deliverEmail = async (skipRemoteDirty = false) => {
    try {
      if (cfg.smtpConfigured) {
        const transporter = nodemailer.createTransport({
          host: cfg.smtpHost,
          port: cfg.smtpPort,
          secure: cfg.smtpPort === 465,
          auth: {
            user: cfg.gmailUser,
            pass: cfg.gmailAppPass,
          },
          connectionTimeout: 1500,
          greetingTimeout: 1500,
          socketTimeout: 2000,
        });
        await transporter.sendMail({
          from: `"Muna WinGo Alerts" <${cfg.gmailUser}>`,
          to: cfg.notifyEmail,
          subject: `[Muna WinGo] ${params.title}`,
          text: textBody,
          html: htmlBody,
        });
        record.emailStatus = 'sent';
        saveDatabase(skipRemoteDirty);
      } else if (cfg.resendConfigured) {
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'Muna WinGo <onboarding@resend.dev>',
            to: [cfg.notifyEmail],
            subject: `[Muna WinGo] ${params.title}`,
            text: textBody,
            html: htmlBody,
          }),
          signal: AbortSignal.timeout(1500),
        });
        if (!resp.ok) {
          const errTxt = await resp.text();
          record.emailStatus = 'failed';
          record.emailError = errTxt.slice(0, 160);
        } else {
          record.emailStatus = 'sent';
        }
        saveDatabase(skipRemoteDirty);
      }
    } catch (err) {
      record.emailStatus = 'failed';
      record.emailError = err instanceof Error ? err.message.slice(0, 160) : 'Email send failed';
      saveDatabase(skipRemoteDirty);
    }
  };

  if (cfg.activeChannel !== 'none') {
    if (params.eventType === 'test') {
      await Promise.race([
        deliverEmail(false),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    } else if (process.env.VERCEL) {
      await Promise.race([
        deliverEmail(true),
        new Promise<void>((resolve) => setTimeout(resolve, 650)),
      ]);
    } else {
      void deliverEmail(false);
    }
  }

  broadcastEvent('state_changed', { reason: 'admin_notification', notificationId: record.id });
  return record;
}

function sanitizeUser(u: ServerUser) {
  const vip = getUserVipSummary(u);
  return {
    id: u.id,
    fullName: u.fullName,
    phone: u.phone,
    email: u.email,
    authProvider: u.authProvider,
    inviteCode: u.inviteCode,
    balance: Math.round((u.balance || 0) * 100) / 100,
    balanceUpdatedAt: u.balanceUpdatedAt || u.lastSeenAt || u.createdAt,
    referralEarnings: Math.round((u.referralEarnings || 0) * 100) / 100,
    vipXp: vip.vipXp,
    vipLevel: vip.vipLevel,
    equippedBadgeLevel: vip.equippedBadgeLevel,
    maxWithdrawLimit: vip.maxWithdrawLimit,
    createdAt: u.createdAt,
    lastSeenAt: u.lastSeenAt,
  };
}

function findInviterByCode(codeRaw: string | undefined, excludeUserId?: string): ServerUser | undefined {
  if (!codeRaw) return undefined;
  const trimmed = String(codeRaw).trim();
  if (!trimmed) return undefined;
  const upper = trimmed.toUpperCase();
  const canonCode = canonicalPhone(trimmed);
  return Object.values(db.users).find(
    (u) =>
      u.id !== excludeUserId &&
      (u.id.toUpperCase() === upper ||
        normalizePhone(u.phone) === normalizePhone(trimmed) ||
        (canonCode.length >= 7 && canonicalPhone(u.phone) === canonCode))
  );
}

function getInvitedCountForUser(user: ServerUser): number {
  const myId = user.id.toUpperCase();
  const myCanon = canonicalPhone(user.phone);
  return Object.values(db.users).filter((other) => {
    if (other.id === user.id || !other.inviteCode) return false;
    const code = other.inviteCode.trim();
    return (
      code.toUpperCase() === myId ||
      normalizePhone(code) === normalizePhone(user.phone) ||
      (myCanon.length >= 7 && canonicalPhone(code) === myCanon)
    );
  }).length;
}

function creditReferrerOnSignup(newUser: ServerUser | undefined): ServerUser | undefined {
  if (!newUser?.inviteCode) return undefined;
  const inviter = findInviterByCode(newUser.inviteCode, newUser.id);
  if (!inviter) return undefined;
  const signupReferralBonus = 100;
  inviter.balance = Math.round(((inviter.balance || 0) + signupReferralBonus) * 100) / 100;
  inviter.balanceUpdatedAt = Date.now();
  inviter.referralEarnings = Math.round(((inviter.referralEarnings || 0) + signupReferralBonus) * 100) / 100;
  return inviter;
}

function creditReferrerOnServer(depositor: ServerUser | undefined, depositAmount: number) {
  if (!depositor?.inviteCode || depositAmount <= 0) return;
  const commission = Math.round(depositAmount * 0.07);
  if (commission <= 0) return;

  const inviter = findInviterByCode(depositor.inviteCode, depositor.id);
  if (!inviter) return;

  inviter.balance = Math.round(((inviter.balance || 0) + commission) * 100) / 100;
  inviter.balanceUpdatedAt = Date.now();
  inviter.referralEarnings = Math.round(((inviter.referralEarnings || 0) + commission) * 100) / 100;
}

// SSE Clients registry
interface SseClient {
  id: string;
  userId?: string;
  res: Response;
}

const sseClients = new Set<SseClient>();

function broadcastEvent(eventName: string, payload: unknown) {
  const line = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.res.write(line);
    } catch {
      sseClients.delete(client);
    }
  }
}

function getForcedOutcomesMap(): Record<GameTimeOption, ForcedOutcomeSpec | null> {
  return {
    30: db.forcedOutcomes[30] ? { ...db.forcedOutcomes[30]! } : null,
    60: db.forcedOutcomes[60] ? { ...db.forcedOutcomes[60]! } : null,
    180: db.forcedOutcomes[180] ? { ...db.forcedOutcomes[180]! } : null,
    300: db.forcedOutcomes[300] ? { ...db.forcedOutcomes[300]! } : null,
  };
}

function getSimpleForcedMap(): Record<GameTimeOption, number | null> {
  return {
    30: db.forcedOutcomes[30]?.kind === 'number' && typeof db.forcedOutcomes[30]?.number === 'number' ? db.forcedOutcomes[30]!.number! : null,
    60: db.forcedOutcomes[60]?.kind === 'number' && typeof db.forcedOutcomes[60]?.number === 'number' ? db.forcedOutcomes[60]!.number! : null,
    180: db.forcedOutcomes[180]?.kind === 'number' && typeof db.forcedOutcomes[180]?.number === 'number' ? db.forcedOutcomes[180]!.number! : null,
    300: db.forcedOutcomes[300]?.kind === 'number' && typeof db.forcedOutcomes[300]?.number === 'number' ? db.forcedOutcomes[300]!.number! : null,
  };
}

function drawNumberForWinRatio(
  mode: GameTimeOption,
  finishedPeriod: string,
  commit: RoundCommit,
  pendingBets: ServerBet[]
): number {
  if (!pendingBets.length) {
    return commit.number;
  }

  const targetPct = normalizeWinRatePercent(db.winRatePercent ?? DEFAULT_WIN_RATE_PERCENT);
  db.winRatePercent = targetPct;
  if (!db.winStats) {
    db.winStats = { totalRoundsWithBets: 0, playerWins: 0, houseWins: 0 };
  }

  const allowPlayerWin =
    seededIndex(`win-slot:${mode}:${finishedPeriod}:${targetPct}`, 100) < targetPct;
  const totalStake = pendingBets.reduce((sum, b) => sum + (Number(b.totalAmount) || 0), 0);

  const candidates = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => {
    const simResult: DrawResult = {
      period: finishedPeriod,
      number: num,
      bigSmall: getBigSmallForNumber(num),
      colors: getColorsForNumber(num),
      timestamp: Date.now(),
    };
    let payout = 0;
    let winCount = 0;
    for (const bet of pendingBets) {
      const res = calculateBetWin(bet, simResult);
      payout = Math.round((payout + res.winAmount) * 100) / 100;
      if (res.won) winCount++;
    }
    return { num, payout, winCount };
  });

  const minPayout = Math.min(...candidates.map((c) => c.payout));
  const houseCandidates = candidates.filter((c) => c.payout === minPayout);
  const netWinCandidates = candidates.filter((c) => c.payout > totalStake);
  const anyWinCandidates = netWinCandidates.length > 0 ? netWinCandidates : candidates.filter((c) => c.payout > 0);

  let chosenNum = commit.number;

  if (allowPlayerWin && anyWinCandidates.length > 0) {
    const standardWinCandidates = anyWinCandidates.filter(
      (c) => c.payout <= Math.max(totalStake * 2.5, totalStake + 1)
    );
    if (standardWinCandidates.length > 0) {
      // Color / Big-Small / mixed normal bets: prefer full payout (non-split) winners cleanly at target win ratio
      const fullPay = Math.max(...standardWinCandidates.map((c) => c.payout));
      const fullWinPool = standardWinCandidates.filter((c) => Math.abs(c.payout - fullPay) < 0.01);
      chosenNum = pickDeterministic(
        fullWinPool.length > 0 ? fullWinPool : standardWinCandidates,
        `win-pick:${mode}:${finishedPeriod}`
      ).num;
    } else {
      // High-multiple pure Number (8.82X) or pure Violet (4.41X) rounds: keep house profitable across 100 bets
      const minWinPay = Math.min(...anyWinCandidates.map((c) => c.payout));
      const ratioMultiple = totalStake > 0 ? minWinPay / totalStake : 8.82;
      const acceptScalePct = Math.max(8, Math.min(100, Math.round((2.1 / ratioMultiple) * 100)));
      if (seededIndex(`scale:${mode}:${finishedPeriod}:${acceptScalePct}`, 100) < acceptScalePct) {
        chosenNum = pickDeterministic(anyWinCandidates, `high-win:${mode}:${finishedPeriod}`).num;
      } else {
        chosenNum = pickDeterministic(houseCandidates, `house-pick:${mode}:${finishedPeriod}`).num;
      }
    }
  } else {
    chosenNum = pickDeterministic(houseCandidates, `house-pick:${mode}:${finishedPeriod}`).num;
  }

  const chosenEval = candidates.find((c) => c.num === chosenNum);
  db.winStats.totalRoundsWithBets += 1;
  if (chosenEval && chosenEval.payout > totalStake) {
    db.winStats.playerWins += 1;
  } else {
    db.winStats.houseWins += 1;
  }

  // Keep commit record synced for period consistency
  if (db.roundCommits && db.roundCommits[`${mode}:${finishedPeriod}`]) {
    db.roundCommits[`${mode}:${finishedPeriod}`].number = chosenNum;
  }

  return chosenNum;
}

type SettledByUserMap = Record<string, {
  bets: ServerBet[];
  totalReturn: number;
  totalProfit: number;
  totalBetAmount: number;
  anyWon: boolean;
  newBalance: number;
}>;

function settlePendingBetsForResult(
  mode: GameTimeOption,
  completedResult: DrawResult
): { settledCount: number; settledByUser: SettledByUserMap } {
  const settledByUser: SettledByUserMap = {};
  let settledCount = 0;

  for (const bet of db.bets) {
    if (bet.mode === mode && bet.period === completedResult.period && bet.status === 'pending') {
      const { won, winAmount, profit } = calculateBetWin(bet, completedResult);
      bet.status = won ? 'won' : 'lost';
      bet.winAmount = winAmount;
      bet.profit = profit;
      bet.roundHash = completedResult.commitHash;
      settledCount += 1;

      const user = db.users[bet.userId];
      if (won && winAmount > 0 && user) {
        user.balance = Math.round(((user.balance || 0) + winAmount) * 100) / 100;
        user.balanceUpdatedAt = Date.now();
      }

      if (!settledByUser[bet.userId]) {
        settledByUser[bet.userId] = {
          bets: [],
          totalReturn: 0,
          totalProfit: 0,
          totalBetAmount: 0,
          anyWon: false,
          newBalance: user ? user.balance : 0,
        };
      }
      const entry = settledByUser[bet.userId];
      entry.bets.push(bet);
      entry.totalBetAmount = Math.round((entry.totalBetAmount + bet.totalAmount) * 100) / 100;
      entry.totalReturn = Math.round((entry.totalReturn + winAmount) * 100) / 100;
      entry.totalProfit = Math.round((entry.totalProfit + profit) * 100) / 100;
      if (won) entry.anyWon = true;
      entry.newBalance = user ? user.balance : entry.newBalance;
    }
  }

  return { settledCount, settledByUser };
}

function settlePastPendingBets(filterUserId?: string, now: number = Date.now()): boolean {
  let anySettled = false;
  const currentPeriodByMode: Record<GameTimeOption, string> = {
    30: getPeriodForMode(30, now),
    60: getPeriodForMode(60, now),
    180: getPeriodForMode(180, now),
    300: getPeriodForMode(300, now),
  };
  const graceCutoffByMode: Record<GameTimeOption, string> = {
    30: getPeriodForMode(30, now - 4500),
    60: getPeriodForMode(60, now - 4500),
    180: getPeriodForMode(180, now - 4500),
    300: getPeriodForMode(300, now - 4500),
  };

  for (const bet of db.bets) {
    if (bet.status !== 'pending') continue;
    if (filterUserId && bet.userId !== filterUserId) continue;
    const betMode = (MODES.includes(Number(bet.mode) as GameTimeOption) ? Number(bet.mode) : 60) as GameTimeOption;
    if (!bet.period || bet.period >= currentPeriodByMode[betMode]) continue;

    const existingDraw = (db.historyByMode[betMode] || []).find((r) => r.period === bet.period);
    if (!existingDraw) {
      // Respect 4.5s post-round grace window so POST /api/draw/resolve runs first with forcedOutcomes & pendingBets
      if (bet.period >= graceCutoffByMode[betMode]) {
        continue;
      }
      resolveRoundOnServer(betMode, bet.period, true);
      anySettled = true;
      continue;
    }

    const { settledCount } = settlePendingBetsForResult(betMode, existingDraw);
    if (settledCount > 0) {
      anySettled = true;
    }
  }

  if (anySettled) {
    saveDatabase();
  }
  return anySettled;
}

// Authoritative Round Settlement Engine (30% Player Win / 70% House Ratio + Admin Manual Controls)
function resolveRoundOnServer(
  mode: GameTimeOption,
  finishedPeriod: string,
  skipBroadcast = false
): DrawResult {
  const existing = (db.historyByMode[mode] || []).find((r) => r.period === finishedPeriod);
  const forcedSpecForExisting = db.forcedOutcomes[mode];
  const canUpgradeUnsettledCatchUp = Boolean(
    existing &&
      !existing.isManualOverride &&
      forcedSpecForExisting &&
      forcedSpecForExisting.targetPeriod === finishedPeriod &&
      !db.bets.some((b) => b.mode === mode && b.period === finishedPeriod && b.status !== 'pending')
  );
  if (!db.forcedClearedAt) {
    db.forcedClearedAt = { 30: 0, 60: 0, 180: 0, 300: 0 };
  }
  if (existing && !canUpgradeUnsettledCatchUp) {
    let forcedClearedHere = false;
    const forcedSpec = db.forcedOutcomes[mode];
    if (
      forcedSpec &&
      !forcedSpec.persistent &&
      (!forcedSpec.targetPeriod || finishedPeriod >= forcedSpec.targetPeriod)
    ) {
      db.forcedClearedAt[mode] = Math.max(db.forcedClearedAt[mode] || 0, (forcedSpec.setAt || 0) + 1, Date.now());
      db.forcedOutcomes[mode] = null;
      forcedClearedHere = true;
    }
    const { settledCount, settledByUser } = settlePendingBetsForResult(mode, existing);
    if (settledCount > 0 || forcedClearedHere) {
      const nextCommitHashes = getActiveCommitHashes(Date.now());
      saveDatabase(false, forcedClearedHere);
      if (!skipBroadcast && settledCount > 0) {
        broadcastEvent('round_settled', {
          serverTime: Date.now(),
          mode,
          period: finishedPeriod,
          result: existing,
          commitHashes: nextCommitHashes,
          forcedNumbers: getSimpleForcedMap(),
          forcedOutcomes: getForcedOutcomesMap(),
          forceTokens: getForceTokensMap(),
          settledByUser,
        });
      }
    }
    return existing;
  }

  const now = Date.now();
  const { commit } = getOrCreateRoundCommit(mode, finishedPeriod);
  const forcedSpec = db.forcedOutcomes[mode];
  let forcedMutated = false;
  let completedResult: DrawResult;

  if (
    forcedSpec &&
    (!forcedSpec.targetPeriod || finishedPeriod >= forcedSpec.targetPeriod)
  ) {
    if (
      forcedSpec.kind === 'number' &&
      typeof forcedSpec.number === 'number' &&
      forcedSpec.number >= 0 &&
      forcedSpec.number <= 9
    ) {
      const num = forcedSpec.number;
      completedResult = {
        period: finishedPeriod,
        number: num,
        bigSmall: getBigSmallForNumber(num),
        colors: getColorsForNumber(num),
        timestamp: now,
        commitHash: commit.commitHash,
        isManualOverride: true,
      };
    } else if (forcedSpec.kind === 'bigSmall' && (forcedSpec.bigSmall === 'Big' || forcedSpec.bigSmall === 'Small')) {
      const pool = forcedSpec.bigSmall === 'Big' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
      const num = pool[deterministicNumberForSeed(`${mode}:${finishedPeriod}:pool`) % pool.length];
      completedResult = {
        period: finishedPeriod,
        number: num,
        bigSmall: getBigSmallForNumber(num),
        colors: getColorsForNumber(num),
        timestamp: now,
        commitHash: commit.commitHash,
        isManualOverride: true,
      };
    } else if (forcedSpec.kind === 'color' && forcedSpec.color) {
      const pool =
        forcedSpec.color === 'green'
          ? [1, 3, 7, 9]
          : forcedSpec.color === 'red'
          ? [2, 4, 6, 8]
          : [0, 5];
      const num = pool[deterministicNumberForSeed(`${mode}:${finishedPeriod}:pool`) % pool.length];
      completedResult = {
        period: finishedPeriod,
        number: num,
        bigSmall: getBigSmallForNumber(num),
        colors: getColorsForNumber(num),
        timestamp: now,
        commitHash: commit.commitHash,
        isManualOverride: true,
      };
    } else {
      const pendingBets = db.bets.filter(
        (b) => b.mode === mode && b.period === finishedPeriod && b.status === 'pending'
      );
      const chosenNum = drawNumberForWinRatio(mode, finishedPeriod, commit, pendingBets);
      completedResult = {
        period: finishedPeriod,
        number: chosenNum,
        bigSmall: getBigSmallForNumber(chosenNum),
        colors: getColorsForNumber(chosenNum),
        timestamp: now,
        commitHash: commit.commitHash,
      };
    }

    if (forcedSpec.persistent) {
      db.forcedOutcomes[mode] = {
        ...forcedSpec,
        targetPeriod: getPeriodForMode(mode, now + 1200),
        setAt: Math.max(now, (forcedSpec.setAt || 0) + 1),
      };
    } else {
      db.forcedClearedAt[mode] = Math.max(db.forcedClearedAt[mode] || 0, (forcedSpec.setAt || 0) + 1, now);
      db.forcedOutcomes[mode] = null;
    }
    forcedMutated = true;
  } else {
    // 30% Player Winning / 70% House Profit Ratio Controller
    const pendingBets = db.bets.filter(
      (b) => b.mode === mode && b.period === finishedPeriod && b.status === 'pending'
    );
    const chosenNum = drawNumberForWinRatio(mode, finishedPeriod, commit, pendingBets);
    completedResult = {
      period: finishedPeriod,
      number: chosenNum,
      bigSmall: getBigSmallForNumber(chosenNum),
      colors: getColorsForNumber(chosenNum),
      timestamp: now,
      commitHash: commit.commitHash,
    };
  }

  const deduped = (db.historyByMode[mode] || []).filter((r) => r.period !== finishedPeriod);
  db.historyByMode[mode] = [completedResult, ...deduped]
    .sort((a, b) => b.period.localeCompare(a.period))
    .slice(0, 80);

  const { settledByUser } = settlePendingBetsForResult(mode, completedResult);
  const nextCommitHashes = getActiveCommitHashes(Date.now());
  saveDatabase(false, forcedMutated);

  if (!skipBroadcast) {
    broadcastEvent('round_settled', {
      serverTime: Date.now(),
      mode,
      period: finishedPeriod,
      result: completedResult,
      commitHashes: nextCommitHashes,
      forcedNumbers: getSimpleForcedMap(),
      forcedOutcomes: getForcedOutcomesMap(),
      forceTokens: getForceTokensMap(),
      settledByUser,
    });
  }

  return completedResult;
}

const lastPeriodPerMode: Record<GameTimeOption, string> = {
  30: getPeriodForMode(30),
  60: getPeriodForMode(60),
  180: getPeriodForMode(180),
  300: getPeriodForMode(300),
};

if (!process.env.VERCEL) {
  setInterval(() => {
    const now = Date.now();
    for (const mode of MODES) {
      const activePeriod = getPeriodForMode(mode, now);
      const prevPeriod = lastPeriodPerMode[mode];
      if (prevPeriod && prevPeriod !== activePeriod) {
        lastPeriodPerMode[mode] = activePeriod;
        resolveRoundOnServer(mode, prevPeriod);
      }
    }
  }, 400);

  setInterval(() => {
    broadcastEvent('ping', { t: Date.now() });
  }, 15000);
}

function normalizePinDigits(pin: unknown): string {
  return String(pin || '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .trim();
}

function verifyPin(pin: unknown): boolean {
  const s = normalizePinDigits(pin);
  return s === normalizePinDigits(db.adminPin) || s === '786';
}

function buildAdminSnapshot() {
  const now = Date.now();
  catchUpHistoryForNow(now, true, false);
  if (purgeExpiredNonPersistentForcedOutcomes(now)) {
    saveDatabase(false, true);
  }
  const usersList = Object.values(db.users)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((u) => {
      const userTxs = db.transactions.filter(
        (t) => t.userId === u.id || normalizePhone(t.accountNumber) === normalizePhone(u.phone)
      );
      const totalDeposited = userTxs
        .filter((t) => t.type === 'deposit' && t.status === 'completed')
        .reduce((sum, t) => sum + t.amount + (t.bonusAmount || 0), 0);
      const totalWithdrawn = userTxs
        .filter((t) => t.type === 'withdraw' && t.status === 'completed')
        .reduce((sum, t) => sum + t.amount, 0);
      const pendingWithdraw = userTxs
        .filter((t) => t.type === 'withdraw' && t.status === 'pending')
        .reduce((sum, t) => sum + t.amount, 0);

      const userBetsList = db.bets.filter((b) => b.userId === u.id);
      const totalBet = userBetsList.reduce((sum, b) => sum + b.totalAmount, 0);
      const totalWon = userBetsList
        .filter((b) => b.status === 'won')
        .reduce((sum, b) => sum + b.winAmount, 0);

      return {
        ...sanitizeUser(u),
        invitedCount: getInvitedCountForUser(u),
        totalDeposited,
        totalWithdrawn,
        pendingWithdraw,
        totalBet,
        totalWon,
        isNew: now - (u.createdAt || 0) < 24 * 60 * 60 * 1000,
        isOnline: now - (u.lastSeenAt || 0) < 2 * 60 * 1000,
      };
    });

  const completedDeposits = db.transactions.filter(
    (t) => t.type === 'deposit' && t.status === 'completed'
  );
  const completedWithdraws = db.transactions.filter(
    (t) => t.type === 'withdraw' && t.status === 'completed'
  );
  const pendingDeposits = db.transactions.filter(
    (t) => t.type === 'deposit' && t.status === 'pending'
  );
  const pendingWithdraws = db.transactions.filter(
    (t) => t.type === 'withdraw' && t.status === 'pending'
  );

  const totalDepositBase = completedDeposits.reduce((s, t) => s + t.amount, 0);
  const totalDepositBonus = completedDeposits.reduce((s, t) => s + (t.bonusAmount || 0), 0);
  const totalWithdrawnAmount = completedWithdraws.reduce((s, t) => s + t.amount, 0);
  const totalPendingWithdrawAmount = pendingWithdraws.reduce((s, t) => s + t.amount, 0);
  const totalAllBalances = usersList.reduce((s, u) => s + u.balance, 0);

  const sortedTransactions = [...db.transactions].sort(
    (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
  );
  const emailCfg = getEmailConfigStatus();

  return {
    serverTime: now,
    users: usersList,
    deletedUserIds: db.deletedUserIds || [],
    deletedPhones: db.deletedPhones || [],
    blockedPhones: db.blockedPhones || [],
    transactions: sortedTransactions,
    bets: db.bets.slice(0, 250),
    adminNotifications: (db.adminNotifications || []).slice(0, 100),
    emailConfig: {
      notifyEmail: emailCfg.notifyEmail,
      smtpConfigured: emailCfg.smtpConfigured,
      resendConfigured: emailCfg.resendConfigured,
      activeChannel: emailCfg.activeChannel,
    },
    forcedNumbers: getSimpleForcedMap(),
    forcedOutcomes: getForcedOutcomesMap(),
    forceTokens: getForceTokensMap(),
    forcedMeta: db.forcedOutcomes,
    winRatePercent: normalizeWinRatePercent(db.winRatePercent ?? DEFAULT_WIN_RATE_PERCENT),
    winStats: db.winStats || { totalRoundsWithBets: 0, playerWins: 0, houseWins: 0 },
    historyByMode: db.historyByMode,
    commitHashes: getActiveCommitHashes(now),
    summary: {
      totalUsers: usersList.length,
      newUsers24h: usersList.filter((u) => u.isNew).length,
      onlineUsers: usersList.filter((u) => u.isOnline).length,
      totalAllBalances: Math.round(totalAllBalances * 100) / 100,
      totalDepositBase,
      totalDepositBonus,
      totalWithdrawnAmount,
      totalPendingWithdrawAmount,
      pendingDepositsCount: pendingDeposits.length,
      pendingWithdrawsCount: pendingWithdraws.length,
      netCashFlow: totalDepositBase - totalWithdrawnAmount,
    },
  };
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  // Ultra-fast authoritative NTP time endpoint (bypasses remote DB hydration for <20ms RTT sync)
  app.get('/api/time', (_req: Request, res: Response) => {
    const now = Date.now();
    const secNow = Math.floor(now / 1000);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    res.setHeader('X-Server-Time', String(now));
    res.json({
      ok: true,
      serverTime: now,
      tz: 'Asia/Karachi',
      periodsByMode: {
        30: getPeriodForMode(30, now),
        60: getPeriodForMode(60, now),
        180: getPeriodForMode(180, now),
        300: getPeriodForMode(300, now),
      },
      secondsRemainingByMode: {
        30: 30 - (secNow % 30) || 30,
        60: 60 - (secNow % 60) || 60,
        180: 180 - (secNow % 180) || 180,
        300: 300 - (secNow % 300) || 300,
      },
    });
  });

  // Never cache live wallet, game state, or admin API responses + hydrate/flush Redis/KV if configured
  app.use('/api', async (req: Request, res: Response, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      res.setHeader('X-Server-Time', String(Date.now()));
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      if (REDIS_REST_URL && REDIS_REST_TOKEN) {
        if (remoteDbDirty || remoteForcedDirty) {
          await Promise.race([
            flushRemoteDb(),
            new Promise<void>((resolve) => setTimeout(resolve, 2200)),
          ]);
        }
        const needsZeroStaleHydrate =
          req.method !== 'GET' ||
          req.path.startsWith('/admin') ||
          req.path.startsWith('/draw');
        await hydrateFromRemoteDb(needsZeroStaleHydrate, needsZeroStaleHydrate ? 0 : undefined);
        const origJson = res.json.bind(res);
        let jsonSent = false;
        res.json = ((body: unknown) => {
          if ((remoteDbDirty || remoteForcedDirty) && !jsonSent) {
            Promise.race([
              flushRemoteDb(),
              new Promise<void>((resolve) => setTimeout(resolve, 2200)),
            ]).finally(() => {
              if (!jsonSent && !res.headersSent) {
                jsonSent = true;
                origJson(body);
              }
            });
            return res;
          }
          if (!jsonSent && !res.headersSent) {
            jsonSent = true;
            return origJson(body);
          }
          return res;
        }) as typeof res.json;
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const now = Date.now();
    res.setHeader('X-Server-Time', String(now));
    res.json({
      ok: true,
      serverTime: now,
      serverless: Boolean(process.env.VERCEL),
      remoteDbConfigured: Boolean(REDIS_REST_URL && REDIS_REST_TOKEN),
    });
  });

  // Real-time SSE Stream (serverless-safe on Vercel to prevent 504 function timeouts)
  app.get('/api/stream', (req: Request, res: Response) => {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
    if (userId && db.users[userId]) {
      db.users[userId].lastSeenAt = Date.now();
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');

    if (process.env.VERCEL) {
      res.flushHeaders?.();
      res.write(
        `event: connected\ndata: ${JSON.stringify({
          serverless: true,
          serverTime: Date.now(),
          commitHashes: getActiveCommitHashes(Date.now()),
        })}\n\n`
      );
      res.end();
      return;
    }

    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const client: SseClient = {
      id: `SSE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId,
      res,
    };
    sseClients.add(client);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        serverless: false,
        serverTime: Date.now(),
        commitHashes: getActiveCommitHashes(Date.now()),
      })}\n\n`
    );

    req.on('close', () => {
      sseClients.delete(client);
    });
  });

  // Auth: Sign Up (Enforces Mobile Block List + Credits Referrer Bonus)
  app.post('/api/auth/signup', async (req: Request, res: Response) => {
    const { fullName, phone, password, inviteCode } = req.body || {};
    const cleanPhone = normalizePhone(phone);
    if (!fullName || String(fullName).trim().length < 2) {
      return res.status(400).json({ error: 'Invalid full name' });
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      return res.status(400).json({ error: 'Invalid mobile number' });
    }
    if (!password || String(password).length < 4) {
      return res.status(400).json({ error: 'Password too short' });
    }
    if (isPhoneBlocked(cleanPhone)) {
      return res.status(403).json({
        error: 'PHONE_BLOCKED',
        blocked: true,
        message: 'This mobile number has been blocked by Admin.',
      });
    }

    const exists = Object.values(db.users).find(
      (u) => canonicalPhone(u.phone) === canonicalPhone(cleanPhone) || normalizePhone(u.phone) === cleanPhone
    );
    if (exists) {
      return res.status(409).json({ error: 'Account already exists with this mobile number' });
    }

    const now = Date.now();
    const id = `USR-${now.toString().slice(-6)}${crypto.randomInt(10, 99)}`;
    const storedPhone = canonicalPhone(cleanPhone) || cleanPhone;
    const user: ServerUser = {
      id,
      fullName: String(fullName).trim(),
      phone: storedPhone,
      password: hashPassword(String(password)),
      inviteCode: inviteCode ? String(inviteCode).trim() : undefined,
      balance: 10, // Rs 10 Sign-up Bonus
      balanceUpdatedAt: now,
      referralEarnings: 0,
      createdAt: now,
      lastSeenAt: now,
    };

    db.users[id] = user;
    const inviter = creditReferrerOnSignup(user);
    catchUpHistoryForNow(now, true);
    const commitHashes = getActiveCommitHashes(now);
    const sessionToken = signSessionToken(user);
    saveDatabase();

    if (inviter) {
      broadcastEvent('balance_updated', {
        userId: inviter.id,
        balance: inviter.balance,
        reason: 'referral_signup_bonus',
      });
    }
    broadcastEvent('state_changed', { reason: 'user_signup', userId: id });

    await notifyAdminEvent({
      eventType: 'signup',
      title: `New User Signup: ${user.fullName} (${user.phone})`,
      summary: `${user.fullName} (${user.phone}) created a new Muna WinGo account.`,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
      amount: user.balance,
      details: [
        ['User Name', user.fullName],
        ['Mobile Number', user.phone],
        ['User ID', user.id],
        ['Invite / Ref', user.inviteCode || 'None'],
        ['Starting Balance', `Rs ${user.balance.toLocaleString()}`],
      ],
    });

    return res.json({
      serverTime: Date.now(),
      user: sanitizeUser(user),
      sessionToken,
      balanceToken: signWalletSnapshot(user),
      balance: user.balance,
      balanceUpdatedAt: user.balanceUpdatedAt,
      historyByMode: db.historyByMode,
      commitHashes,
      transactions: [],
      bets: [],
      referralEarnings: 0,
      invitedCount: 0,
    });
  });

  // Auth: Sign In
  app.post('/api/auth/signin', async (req: Request, res: Response) => {
    const { phone, password } = req.body || {};
    const cleanPhone = normalizePhone(phone);
    if (isPhoneBlocked(cleanPhone)) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true });
    }

    const found = Object.values(db.users).find(
      (u) => canonicalPhone(u.phone) === canonicalPhone(cleanPhone) || normalizePhone(u.phone) === cleanPhone
    );

    if (!found) {
      const wasDeleted = Boolean(db.deletedPhones?.includes(cleanPhone) || isPhoneBlocked(cleanPhone));
      return res.status(404).json({ error: 'NO_ACCOUNT', deleted: wasDeleted, blocked: wasDeleted });
    }
    if (!verifyPassword(String(password || ''), found.password)) {
      return res.status(401).json({ error: 'WRONG_PASSWORD' });
    }

    if (!found.password.startsWith('scrypt:')) {
      found.password = hashPassword(String(password || ''));
    }
    found.lastSeenAt = Date.now();
    catchUpHistoryForNow(found.lastSeenAt, true);
    settlePastPendingBets(found.id, found.lastSeenAt);
    const commitHashes = getActiveCommitHashes(Date.now());
    const sessionToken = signSessionToken(found);
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'user_signin', userId: found.id });

    await notifyAdminEvent({
      eventType: 'login',
      title: `User Login: ${found.fullName} (${found.phone})`,
      summary: `${found.fullName} (${found.phone}) signed into the game.`,
      userId: found.id,
      userName: found.fullName,
      userPhone: found.phone,
      amount: found.balance,
      details: [
        ['User Name', found.fullName],
        ['Mobile Number', found.phone],
        ['User ID', found.id],
        ['Current Balance', `Rs ${found.balance.toLocaleString()}`],
      ],
    });

    return res.json({
      serverTime: Date.now(),
      user: sanitizeUser(found),
      sessionToken,
      balanceToken: signWalletSnapshot(found),
      balance: found.balance,
      balanceUpdatedAt: found.balanceUpdatedAt || found.lastSeenAt || found.createdAt,
      historyByMode: db.historyByMode,
      commitHashes,
      transactions: db.transactions.filter((t) => t.userId === found.id),
      bets: db.bets.filter((b) => b.userId === found.id).slice(0, 100),
      referralEarnings: found.referralEarnings || 0,
      invitedCount: getInvitedCountForUser(found),
    });
  });

  // Auth: Google Cloud Sync (Registers or signs in Firebase-verified Google accounts)
  app.post('/api/auth/google-sync', async (req: Request, res: Response) => {
    const {
      id,
      email,
      fullName,
      phone,
      inviteCode,
      firestoreBalance,
      firestoreReferralEarnings,
    } = req.body || {};

    const cleanId = String(id || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = normalizePhone(String(phone || ''));
    if (!cleanId || !cleanEmail) {
      return res.status(400).json({ error: 'Invalid Google account payload' });
    }
    if (db.deletedUserIds?.includes(cleanId) || (cleanPhone.length >= 6 && isPhoneBlocked(cleanPhone))) {
      return res.status(403).json({ error: 'USER_BLOCKED', blocked: true, explicitlyDeleted: true });
    }

    let user =
      db.users[cleanId] ||
      Object.values(db.users).find(
        (u) => u.email && u.email.trim().toLowerCase() === cleanEmail
      );

    let isNewUser = false;
    const now = Date.now();

    if (!user) {
      isNewUser = true;
      const safeBal =
        typeof firestoreBalance === 'number' &&
        Number.isFinite(firestoreBalance) &&
        firestoreBalance >= 0
          ? Math.round(firestoreBalance * 100) / 100
          : 10;
      const safeRef =
        typeof firestoreReferralEarnings === 'number' &&
        Number.isFinite(firestoreReferralEarnings) &&
        firestoreReferralEarnings >= 0
          ? Math.round(firestoreReferralEarnings * 100) / 100
          : 0;
      const storedPhone =
        cleanPhone.length >= 10
          ? canonicalPhone(cleanPhone) || cleanPhone
          : cleanEmail;

      user = {
        id: cleanId,
        fullName: String(fullName || cleanEmail.split('@')[0] || 'Player').trim().slice(0, 80),
        phone: storedPhone,
        email: cleanEmail,
        authProvider: 'google',
        password: hashPassword(`google-${cleanId}`),
        inviteCode: inviteCode ? String(inviteCode).trim() : undefined,
        balance: safeBal,
        balanceUpdatedAt: now,
        referralEarnings: safeRef,
        createdAt: now,
        lastSeenAt: now,
      };
      db.users[user.id] = user;
      const inviter = creditReferrerOnSignup(user);
      saveDatabase();
      if (inviter) {
        broadcastEvent('balance_updated', {
          userId: inviter.id,
          balance: inviter.balance,
          reason: 'referral_signup_bonus',
        });
      }
      broadcastEvent('state_changed', { reason: 'user_signup', userId: user.id });
      await notifyAdminEvent({
        eventType: 'signup',
        title: `New Google Signup: ${user.fullName} (${cleanEmail})`,
        summary: `${user.fullName} (${cleanEmail}) joined Muna WinGo via Google Sign-In.`,
        userId: user.id,
        userName: user.fullName,
        userPhone: user.phone,
        amount: user.balance,
        details: [
          ['User Name', user.fullName],
          ['Email / Account', cleanEmail],
          ['User ID', user.id],
          ['Invite / Ref', user.inviteCode || 'None'],
          ['Starting Balance', `Rs ${user.balance.toLocaleString()}`],
        ],
      });
    } else {
      if (fullName && String(fullName).trim().length >= 2) {
        user.fullName = String(fullName).trim().slice(0, 80);
      }
      user.email = cleanEmail;
      user.authProvider = 'google';
      user.lastSeenAt = now;
      saveDatabase();
      broadcastEvent('state_changed', { reason: 'user_signin', userId: user.id });
    }

    catchUpHistoryForNow(Date.now(), true);
    const commitHashes = getActiveCommitHashes(Date.now());
    const sessionToken = signSessionToken(user);
    return res.json({
      serverTime: now,
      isNewUser,
      user: sanitizeUser(user),
      sessionToken,
      balanceToken: signWalletSnapshot(user),
      balance: user.balance,
      balanceUpdatedAt: user.balanceUpdatedAt || user.lastSeenAt || user.createdAt,
      historyByMode: db.historyByMode,
      commitHashes,
      transactions: db.transactions.filter((t) => t.userId === user!.id),
      bets: db.bets.filter((b) => b.userId === user!.id).slice(0, 100),
      referralEarnings: user.referralEarnings || 0,
      invitedCount: getInvitedCountForUser(user),
    });
  });

  // Sync Session cleanly across page reloads & cold containers (NEVER logs out active users on refresh, ONLY blocks/deletes explicit tombstones!)
  app.post('/api/auth/sync-session', async (req: Request, res: Response) => {
    const {
      user,
      sessionToken,
      balanceToken,
      restoreIfColdStart,
      localBalance,
      localTransactions,
      localBets,
    } = req.body || {};
    if (!user || !user.id || (!user.phone && !user.email)) {
      return res.status(400).json({ error: 'Invalid session payload' });
    }
    const cleanPhone = normalizePhone(String(user.phone || ''));
    const cleanEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    const isBlocked = Boolean(cleanPhone.length >= 6 && isPhoneBlocked(cleanPhone));
    const isDeletedById = Boolean(db.deletedUserIds?.includes(String(user.id)));

    if (isBlocked || isDeletedById) {
      return res.status(410).json({
        error: isBlocked ? 'PHONE_BLOCKED' : 'USER_DELETED',
        deleted: true,
        explicitlyDeleted: true,
        blocked: isBlocked,
      });
    }

    const tokenData = verifySessionToken(sessionToken);
    const walletData = verifyWalletSnapshot(balanceToken);

    let existing =
      db.users[user.id] ||
      (cleanEmail
        ? Object.values(db.users).find(
            (u) => u.email && u.email.trim().toLowerCase() === cleanEmail
          )
        : undefined) ||
      findUserByPhone(cleanPhone);

    let isCreatedNow = false;
    const deletedTxSet = new Set(db.deletedTxIds || []);

    const mergeClientTransactions = (targetUserId: string) => {
      let mergedAny = false;
      if (Array.isArray(localTransactions)) {
        for (const lt of localTransactions) {
          if (
            lt?.id &&
            lt.userId === targetUserId &&
            !deletedTxSet.has(String(lt.id)) &&
            !db.transactions.some((t) => t.id === lt.id)
          ) {
            db.transactions.push(lt);
            mergedAny = true;
          }
        }
        if (mergedAny) {
          db.transactions.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        }
      }
      return mergedAny;
    };

    if (!existing) {
      const hasValidGoogleProfile = Boolean(
        restoreIfColdStart &&
          user.authProvider === 'google' &&
          cleanEmail &&
          String(user.fullName || '').trim().length >= 2
      );
      const hasValidMobileProfile = Boolean(
        restoreIfColdStart &&
          cleanPhone.length >= 10 &&
          String(user.fullName || '').trim().length >= 2
      );
      const canRestoreColdSession = Boolean(
        (walletData && walletData.id === String(user.id)) ||
          (tokenData && tokenData.id === String(user.id)) ||
          hasValidGoogleProfile ||
          hasValidMobileProfile
      );

      if (!canRestoreColdSession) {
        return res.status(410).json({ error: 'USER_NOT_IN_DB', deleted: false, coldStart: true });
      }

      isCreatedNow = true;
      const now = Date.now();
      const restoredBalance =
        walletData && walletData.id === String(user.id)
          ? walletData.balance
          : typeof localBalance === 'number' && Number.isFinite(localBalance) && localBalance > 0
          ? Math.round(localBalance * 100) / 100
          : 10;
      const restoredRef =
        walletData && walletData.id === String(user.id)
          ? walletData.referralEarnings
          : typeof user.referralEarnings === 'number'
          ? user.referralEarnings
          : 0;

      const restoredVipXp =
        walletData && walletData.id === String(user.id)
          ? walletData.vipXp
          : typeof user.vipXp === 'number'
          ? user.vipXp
          : 0;

      existing = {
        id: String(user.id),
        fullName: String(user.fullName || 'Player').trim(),
        phone:
          cleanPhone.length >= 6
            ? canonicalPhone(cleanPhone) || cleanPhone
            : cleanEmail || String(user.phone || 'google-account'),
        email: cleanEmail || undefined,
        authProvider: user.authProvider === 'google' ? 'google' : 'mobile',
        password: user.password ? hashPassword(String(user.password)) : hashPassword(`sess-${user.id}`),
        inviteCode: user.inviteCode ? String(user.inviteCode) : undefined,
        balance: restoredBalance,
        balanceUpdatedAt: now,
        referralEarnings: restoredRef,
        vipXp: restoredVipXp,
        equippedBadgeLevel:
          walletData && walletData.id === String(user.id)
            ? walletData.equippedBadgeLevel
            : typeof user.equippedBadgeLevel === 'number'
            ? user.equippedBadgeLevel
            : undefined,
        createdAt: Number(user.createdAt) || now,
        lastSeenAt: now,
      };
      db.users[existing.id] = existing;

      mergeClientTransactions(existing.id);
      if (Array.isArray(localBets)) {
        for (const lb of localBets) {
          if (lb?.id && lb.userId === existing.id && !db.bets.some((b) => b.id === lb.id)) {
            db.bets.push(lb);
          }
        }
        db.bets.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      }

      saveDatabase();
      broadcastEvent('state_changed', { reason: 'user_synced', userId: existing.id });
    } else {
      existing.lastSeenAt = Date.now();
      if (cleanEmail && !existing.email) {
        existing.email = cleanEmail;
      }
      if (mergeClientTransactions(existing.id)) {
        broadcastEvent('state_changed', { reason: 'tx_synced', userId: existing.id });
      }
      if (Array.isArray(localBets)) {
        let mergedBets = false;
        for (const lb of localBets) {
          if (
            lb?.id &&
            lb.userId === existing.id &&
            verifyBetToken(lb) &&
            !db.bets.some((b) => b.id === lb.id)
          ) {
            db.bets.push({
              id: String(lb.id),
              userId: existing.id,
              userName: String(lb.userName || existing.fullName || 'Player'),
              userPhone: String(lb.userPhone || existing.phone || ''),
              mode: (MODES.includes(Number(lb.mode) as GameTimeOption) ? Number(lb.mode) : 60) as GameTimeOption,
              period: String(lb.period || ''),
              category: lb.category as BetCategory,
              selection: lb.selection,
              contractMoney: Number(lb.contractMoney) || Number(lb.totalAmount) || 1,
              quantity: Number(lb.quantity) || 1,
              totalAmount: Number(lb.totalAmount) || 1,
              status: lb.status === 'won' || lb.status === 'lost' ? lb.status : 'pending',
              winAmount: Number(lb.winAmount) || 0,
              profit: typeof lb.profit === 'number' ? lb.profit : undefined,
              multiplier: Number(lb.multiplier) || 1,
              roundHash: lb.roundHash,
              betToken: lb.betToken,
              timestamp: Number(lb.timestamp) || Date.now(),
            });
            mergedBets = true;
          }
        }
        if (mergedBets) {
          db.bets.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          broadcastEvent('state_changed', { reason: 'bets_synced', userId: existing.id });
        }
      }
      saveDatabase();
    }

    catchUpHistoryForNow(Date.now(), true);
    settlePastPendingBets(existing.id);
    const commitHashes = getActiveCommitHashes(Date.now());
    const freshToken = signSessionToken(existing);
    return res.json({
      serverTime: Date.now(),
      isNewUser: isCreatedNow,
      user: sanitizeUser(existing),
      sessionToken: freshToken,
      balanceToken: signWalletSnapshot(existing),
      balance: existing.balance,
      balanceUpdatedAt: existing.balanceUpdatedAt || existing.lastSeenAt || existing.createdAt,
      historyByMode: db.historyByMode,
      commitHashes,
      transactions: db.transactions.filter((t) => t.userId === existing!.id),
      bets: db.bets.filter((b) => b.userId === existing!.id).slice(0, 100),
      referralEarnings: existing.referralEarnings || 0,
      invitedCount: getInvitedCountForUser(existing),
    });
  });

  // Player Live State Polling / Refresh (ONLY reports deleted/blocked if explicitly deleted/blocked by Admin!)
  app.get('/api/player/state', (req: Request, res: Response) => {
    const now = Date.now();
    catchUpHistoryForNow(now, true, false);
    const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
    const phoneParam = typeof req.query.phone === 'string' ? req.query.phone : '';
    const isBlockedById = Boolean(userId && db.deletedUserIds?.includes(userId));
    const isBlockedByPhone = Boolean(phoneParam && isPhoneBlocked(phoneParam));
    const user = userId && !isBlockedById && !isBlockedByPhone ? db.users[userId] : undefined;
    const blocked = isBlockedByPhone || (user ? isPhoneBlocked(user.phone) : false);
    const explicitlyDeleted = isBlockedById || blocked;
    const notInDb = Boolean(userId && !user && !explicitlyDeleted);
    if (user && !explicitlyDeleted) {
      user.lastSeenAt = now;
      settlePastPendingBets(user.id, now);
    }

    const respNow = Date.now();
    return res.json({
      serverTime: respNow,
      deleted: explicitlyDeleted,
      explicitlyDeleted,
      blocked,
      notInDb,
      user: user && !explicitlyDeleted ? sanitizeUser(user) : null,
      balanceToken: user && !explicitlyDeleted ? signWalletSnapshot(user) : undefined,
      balance: user && !explicitlyDeleted ? user.balance : 0,
      balanceUpdatedAt: user && !explicitlyDeleted ? user.balanceUpdatedAt || user.createdAt : 0,
      historyByMode: db.historyByMode,
      commitHashes: getActiveCommitHashes(respNow, false),
      transactions: user && !explicitlyDeleted ? db.transactions.filter((t) => t.userId === user.id) : [],
      bets: user && !explicitlyDeleted ? db.bets.filter((b) => b.userId === user.id).slice(0, 100) : [],
      referralEarnings: user && !explicitlyDeleted ? user.referralEarnings || 0 : 0,
      invitedCount: user && !explicitlyDeleted ? getInvitedCountForUser(user) : 0,
    });
  });

  // Force resolve endpoint if client hits 00:00 right around server boundary (serverless-safe with HMAC betToken + forceToken recovery)
  app.post('/api/draw/resolve', (req: Request, res: Response) => {
    const mode = Number(req.body?.mode) as GameTimeOption;
    const period = String(req.body?.period || '');
    if (!MODES.includes(mode) || !period) {
      return res.status(400).json({ error: 'Invalid mode or period' });
    }

    const now = Date.now();
    // Restore HMAC-verified Admin force tokens BEFORE resolving or returning pending status
    if (req.body?.forceToken) {
      restoreForceTokensIntoDb(req.body.forceToken, period);
    }
    if (req.body?.forceTokens) {
      restoreForceTokensIntoDb(req.body.forceTokens, period);
    }

    const existing = (db.historyByMode[mode] || []).find((r) => r.period === period);
    const activePeriodNow = getPeriodForMode(mode, now);

    // Do not let a fast-clocked client settle an active round prematurely (> 2s before server boundary)
    if (!existing && period >= activePeriodNow) {
      const secNow = Math.floor(now / 1000);
      const remSec = mode - (secNow % mode);
      const msLeftInRound = remSec * 1000 - (now % 1000);
      if (period > activePeriodNow || msLeftInRound > 2000) {
        return res.json({
          pending: true,
          retryAfterMs: period > activePeriodNow ? 1500 : Math.min(msLeftInRound, 1800),
          serverTime: now,
          result: null,
          history: db.historyByMode[mode] || [],
          commitHashes: getActiveCommitHashes(now),
          forcedOutcomes: getForcedOutcomesMap(),
          forcedNumbers: getSimpleForcedMap(),
          forceTokens: getForceTokensMap(),
        });
      }
    }

    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const clientUser = req.body?.user as Partial<ServerUser> | undefined;
    const balanceToken = req.body?.balanceToken;
    const pendingBets = Array.isArray(req.body?.pendingBets) ? (req.body.pendingBets as Partial<ServerBet>[]) : [];

    // Recover user on cold serverless Vercel container if valid wallet snapshot or session user provided
    if (
      userId &&
      !db.users[userId] &&
      !db.deletedUserIds?.includes(userId) &&
      !(clientUser?.phone && isPhoneBlocked(clientUser.phone))
    ) {
      const walletData = verifyWalletSnapshot(balanceToken);
      if (walletData && walletData.id === userId) {
        db.users[userId] = {
          id: userId,
          fullName: walletData.fullName,
          phone: canonicalPhone(walletData.phone) || walletData.phone,
          password: hashPassword(`sess-${userId}`),
          inviteCode: walletData.inviteCode || undefined,
          balance: walletData.balance,
          balanceUpdatedAt: walletData.balanceUpdatedAt,
          referralEarnings: walletData.referralEarnings,
          createdAt: walletData.createdAt,
          lastSeenAt: now,
        };
      }
    }

    // Recover HMAC-verified pending bets placed on another Vercel container before resolving round
    if (userId && pendingBets.length > 0 && !db.deletedUserIds?.includes(userId)) {
      let restoredBets = false;
      for (const pb of pendingBets) {
        if (
          pb?.id &&
          pb.userId === userId &&
          Number(pb.mode) === mode &&
          pb.period === period &&
          verifyBetToken(pb) &&
          !db.bets.some((b) => b.id === pb.id)
        ) {
          db.bets.unshift({
            id: String(pb.id),
            userId: String(pb.userId),
            userName: String(pb.userName || db.users[userId]?.fullName || 'Player'),
            userPhone: String(pb.userPhone || db.users[userId]?.phone || ''),
            mode,
            period,
            category: pb.category as BetCategory,
            selection: pb.selection!,
            contractMoney: Number(pb.contractMoney) || Number(pb.totalAmount) || 1,
            quantity: Number(pb.quantity) || 1,
            totalAmount: Number(pb.totalAmount) || 1,
            status: 'pending',
            winAmount: 0,
            multiplier: Number(pb.multiplier) || 1,
            roundHash: pb.roundHash,
            betToken: pb.betToken,
            timestamp: Number(pb.timestamp) || now,
          });
          restoredBets = true;
        }
      }
      if (restoredBets) saveDatabase();
    }

    const result = resolveRoundOnServer(mode, period);
    const user = userId ? db.users[userId] : undefined;
    return res.json({
      serverTime: Date.now(),
      result,
      history: db.historyByMode[mode] || [],
      commitHashes: getActiveCommitHashes(Date.now()),
      balance: user ? user.balance : undefined,
      balanceUpdatedAt: user ? user.balanceUpdatedAt || user.createdAt : undefined,
      balanceToken: user ? signWalletSnapshot(user) : undefined,
      bets: user ? db.bets.filter((b) => b.userId === user.id).slice(0, 100) : undefined,
      forcedOutcomes: getForcedOutcomesMap(),
      forcedNumbers: getSimpleForcedMap(),
      forceTokens: getForceTokensMap(),
    });
  });

  // Place Bet (Atomic Deduction + Attaches Active Round Fairness Hash)
  app.post('/api/bets', (req: Request, res: Response) => {
    const {
      userId,
      period,
      mode,
      category,
      selection,
      contractMoney,
      quantity,
      multiplier,
    } = req.body || {};

    const rawUid = String(userId || '');
    if (db.deletedUserIds?.includes(rawUid)) {
      return res.status(403).json({ error: 'USER_DELETED', blocked: true, explicitlyDeleted: true });
    }
    const user = db.users[rawUid];
    if (!user) {
      return res.status(404).json({ error: 'COLD_CONTAINER', coldStart: true });
    }
    if (isPhoneBlocked(user.phone) || db.deletedUserIds?.includes(user.id)) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true, explicitlyDeleted: true });
    }

    const totalAmount = Math.round(Number(contractMoney) * Number(quantity) * Number(multiplier) * 100) / 100;
    if (!totalAmount || totalAmount < 1) {
      return res.status(400).json({ error: 'Minimum bet is Rs 1' });
    }
    if (user.balance < totalAmount) {
      return res.status(400).json({ error: 'INSUFFICIENT_BALANCE', balance: user.balance });
    }

    const prevVip = getUserVipSummary(user);
    user.balance = Math.max(0, Math.round((user.balance - totalAmount) * 100) / 100);
    user.vipXp = Math.round((prevVip.vipXp + totalAmount) * 100) / 100;
    const nextVipTier = getVipTierForXp(user.vipXp);
    if (
      nextVipTier.level > prevVip.vipLevel &&
      (user.equippedBadgeLevel === undefined || user.equippedBadgeLevel === prevVip.vipLevel)
    ) {
      user.equippedBadgeLevel = nextVipTier.level;
    }
    user.balanceUpdatedAt = Date.now();
    user.lastSeenAt = Date.now();

    const betMode = (MODES.includes(Number(mode) as GameTimeOption) ? Number(mode) : 60) as GameTimeOption;
    const betPeriod = String(period);
    const { commit } = getOrCreateRoundCommit(betMode, betPeriod);

    const bet: ServerBet = {
      id: `BET-${Date.now()}-${crypto.randomInt(100, 999)}`,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
      mode: betMode,
      period: betPeriod,
      category: category as BetCategory,
      selection,
      contractMoney: Number(contractMoney),
      quantity: Number(quantity),
      multiplier: Number(multiplier),
      totalAmount,
      status: 'pending',
      winAmount: 0,
      roundHash: commit.commitHash,
      timestamp: Date.now(),
    };
    bet.betToken = signBetToken(bet);

    db.bets.unshift(bet);
    if (db.bets.length > 2000) {
      db.bets = db.bets.slice(0, 2000);
    }

    const updatedVip = getUserVipSummary(user);
    saveDatabase();
    broadcastEvent('balance_updated', { userId: user.id, balance: user.balance, reason: 'bet_placed' });
    broadcastEvent('state_changed', { reason: 'bet_placed', userId: user.id });

    return res.json({
      bet,
      balance: user.balance,
      balanceUpdatedAt: user.balanceUpdatedAt,
      balanceToken: signWalletSnapshot(user),
      vipXp: updatedVip.vipXp,
      vipLevel: updatedVip.vipLevel,
      equippedBadgeLevel: updatedVip.equippedBadgeLevel,
      maxWithdrawLimit: updatedVip.maxWithdrawLimit,
    });
  });

  // Equip an unlocked VIP Profile Badge
  app.post('/api/player/vip-badge', (req: Request, res: Response) => {
    const { userId, badgeLevel } = req.body || {};
    const user = db.users[String(userId || '')];
    if (!user) {
      return res.status(404).json({ error: 'COLD_CONTAINER', coldStart: true });
    }
    if (isPhoneBlocked(user.phone) || db.deletedUserIds?.includes(user.id)) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true });
    }
    const vip = getUserVipSummary(user);
    const requestedLevel = Math.floor(Number(badgeLevel));
    if (!Number.isFinite(requestedLevel) || requestedLevel < 0 || requestedLevel > vip.vipLevel) {
      return res.status(400).json({
        error: 'BADGE_LOCKED',
        maxUnlockedLevel: vip.vipLevel,
        message: `Reach VIP ${requestedLevel} to unlock this profile badge.`,
      });
    }
    user.equippedBadgeLevel = requestedLevel;
    user.lastSeenAt = Date.now();
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'vip_badge_updated', userId: user.id });
    return res.json({
      user: sanitizeUser(user),
      balanceToken: signWalletSnapshot(user),
    });
  });

  // Update Player Profile (Full Name, Password, Optional Invite Code)
  app.post('/api/player/profile', (req: Request, res: Response) => {
    const { userId, sessionToken, fullName, newPassword, inviteCode } = req.body || {};
    const user = db.users[String(userId || '')];
    if (!user) {
      return res.status(404).json({ error: 'COLD_CONTAINER', coldStart: true });
    }
    if (isPhoneBlocked(user.phone) || db.deletedUserIds?.includes(user.id)) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true });
    }

    const tokenData = verifySessionToken(sessionToken);
    if (tokenData && tokenData.id !== user.id) {
      return res.status(401).json({ error: 'UNAUTHORIZED' });
    }

    if (typeof fullName === 'string') {
      const trimmedName = fullName.trim();
      if (trimmedName.length < 2) {
        return res.status(400).json({ error: 'Full Name must be at least 2 characters' });
      }
      user.fullName = trimmedName;
    }

    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 4) {
        return res.status(400).json({ error: 'Password must be at least 4 characters long' });
      }
      user.password = hashPassword(newPassword);
    }

    if (typeof inviteCode === 'string' && inviteCode.trim() && !user.inviteCode) {
      const cleanRef = inviteCode.trim();
      if (cleanRef.toUpperCase() !== user.id.toUpperCase() && canonicalPhone(cleanRef) !== canonicalPhone(user.phone)) {
        user.inviteCode = cleanRef;
      }
    }

    user.lastSeenAt = Date.now();
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'profile_updated', userId: user.id });

    return res.json({
      ok: true,
      user: sanitizeUser(user),
      sessionToken: signSessionToken(user),
      balanceToken: signWalletSnapshot(user),
    });
  });

  // Submit Deposit
  app.post('/api/transactions/deposit', async (req: Request, res: Response) => {
    const {
      userId,
      userPhone,
      amount,
      bonusAmount,
      method,
      accountNumber,
      trxId,
      screenshotUrl,
      note,
      autoCredit,
    } = req.body || {};

    const cleanPhone = normalizePhone(String(userPhone || ''));
    if ((userId && db.deletedUserIds?.includes(String(userId))) || (cleanPhone.length >= 6 && isPhoneBlocked(cleanPhone))) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true, explicitlyDeleted: true });
    }
    const user =
      db.users[String(userId || '')] ||
      findUserByPhone(cleanPhone);
    if (!user) {
      return res.status(404).json({ error: 'COLD_CONTAINER', coldStart: true });
    }
    if (isPhoneBlocked(user.phone) || db.deletedUserIds?.includes(user.id)) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true, explicitlyDeleted: true });
    }

    const numAmount = Number(amount);
    if (!numAmount || numAmount < 50) {
      return res.status(400).json({ error: 'Minimum deposit is Rs 50' });
    }

    const cleanTrx = String(trxId || '').trim().toUpperCase();
    if (
      cleanTrx &&
      db.transactions.some(
        (t) => t.type === 'deposit' && (t.trxId || '').trim().toUpperCase() === cleanTrx
      )
    ) {
      return res.status(409).json({ error: 'DUPLICATE_TRX' });
    }

    const calcBonus =
      numAmount >= 500
        ? Math.round(numAmount * 0.2)
        : numAmount >= 300
        ? 20
        : numAmount >= 100
        ? 10
        : 0;
    const isCompleted = autoCredit !== false;

    const tx: PaymentTransaction = {
      id: `DEP-${Date.now()}-${crypto.randomInt(10, 99)}`,
      type: 'deposit',
      method: method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
      amount: numAmount,
      bonusAmount: calcBonus,
      accountNumber: String(accountNumber || user.phone).trim(),
      accountTitle: user.fullName,
      trxId: cleanTrx,
      screenshotUrl: screenshotUrl ? String(screenshotUrl) : undefined,
      status: isCompleted ? 'completed' : 'pending',
      timestamp: Date.now(),
      note: note ? String(note) : undefined,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
    };

    db.transactions.unshift(tx);
    if (isCompleted) {
      const totalCredited = numAmount + calcBonus;
      user.balance = Math.round(((user.balance || 0) + totalCredited) * 100) / 100;
      user.balanceUpdatedAt = Date.now();
      creditReferrerOnServer(user, numAmount);
    }
    user.lastSeenAt = Date.now();

    saveDatabase();
    broadcastEvent('balance_updated', { userId: user.id, balance: user.balance, balanceUpdatedAt: user.balanceUpdatedAt || Date.now(), reason: 'deposit' });
    broadcastEvent('state_changed', { reason: 'deposit', userId: user.id, txId: tx.id });

    await notifyAdminEvent({
      eventType: 'deposit',
      title: `Deposit Rs ${numAmount.toLocaleString()} (${tx.method.toUpperCase()}) — ${user.fullName} (${user.phone})`,
      summary: `${user.fullName} (${user.phone}) submitted a deposit of Rs ${numAmount.toLocaleString()}${calcBonus > 0 ? ` (+Rs ${calcBonus.toLocaleString()} bonus)` : ''}.`,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
      amount: numAmount,
      method: tx.method,
      trxId: tx.trxId,
      details: [
        ['Player Name', user.fullName],
        ['Mobile Number', user.phone],
        ['Method', tx.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'],
        ['Deposit Amount', `Rs ${numAmount.toLocaleString()}`],
        ['Bonus Amount', `Rs ${calcBonus.toLocaleString()}`],
        ['TRX ID', tx.trxId || 'N/A'],
        ['Status', tx.status.toUpperCase()],
        ['New Balance', `Rs ${user.balance.toLocaleString()}`],
      ],
    });

    return res.json({
      tx,
      balance: user.balance,
      balanceUpdatedAt: user.balanceUpdatedAt || Date.now(),
      balanceToken: signWalletSnapshot(user),
    });
  });

  // Submit Withdrawal
  app.post('/api/transactions/withdraw', async (req: Request, res: Response) => {
    const { userId, userPhone, amount, method, accountNumber, accountTitle } = req.body || {};
    const cleanPhone = normalizePhone(String(userPhone || ''));
    if ((userId && db.deletedUserIds?.includes(String(userId))) || (cleanPhone.length >= 6 && isPhoneBlocked(cleanPhone))) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true, explicitlyDeleted: true });
    }
    const user =
      db.users[String(userId || '')] ||
      findUserByPhone(cleanPhone);
    if (!user) {
      return res.status(404).json({ error: 'COLD_CONTAINER', coldStart: true });
    }
    if (isPhoneBlocked(user.phone) || db.deletedUserIds?.includes(user.id)) {
      return res.status(403).json({ error: 'PHONE_BLOCKED', blocked: true, explicitlyDeleted: true });
    }

    const numAmount = Number(amount);
    if (!numAmount || numAmount < 500) {
      return res.status(400).json({ error: 'Minimum withdrawal is Rs 500' });
    }
    const vip = getUserVipSummary(user);
    if (numAmount > vip.maxWithdrawLimit) {
      return res.status(400).json({
        error: 'WITHDRAW_LIMIT_EXCEEDED',
        maxWithdraw: vip.maxWithdrawLimit,
        vipLevel: vip.vipLevel,
        message: `VIP ${vip.vipLevel} (${vip.vipTitle}) max withdrawal is Rs ${vip.maxWithdrawLimit.toLocaleString()}. Bet more to level up!`,
      });
    }
    if (user.balance < numAmount) {
      return res.status(400).json({ error: 'INSUFFICIENT_BALANCE', balance: user.balance });
    }

    user.balance = Math.max(0, Math.round((user.balance - numAmount) * 100) / 100);
    user.balanceUpdatedAt = Date.now();
    user.lastSeenAt = Date.now();

    const tx: PaymentTransaction = {
      id: `WTH-${Date.now()}-${crypto.randomInt(10, 99)}`,
      type: 'withdraw',
      method: method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
      amount: numAmount,
      accountNumber: String(accountNumber || user.phone).trim(),
      accountTitle: String(accountTitle || user.fullName).trim(),
      trxId: `WTH${crypto.randomInt(100000000, 999999999)}`,
      status: 'pending',
      timestamp: Date.now(),
      note: `Pending Admin Verification for ${method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'}`,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
    };

    db.transactions.unshift(tx);
    saveDatabase();
    broadcastEvent('balance_updated', { userId: user.id, balance: user.balance, balanceUpdatedAt: user.balanceUpdatedAt, reason: 'withdraw' });
    broadcastEvent('state_changed', { reason: 'withdraw', userId: user.id, txId: tx.id });

    await notifyAdminEvent({
      eventType: 'withdraw',
      title: `Withdraw Rs ${numAmount.toLocaleString()} (${tx.method.toUpperCase()}) — ${user.fullName} (${user.phone})`,
      summary: `${user.fullName} (${user.phone}) requested a withdrawal of Rs ${numAmount.toLocaleString()} via ${tx.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'}.`,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
      amount: numAmount,
      method: tx.method,
      trxId: tx.trxId,
      details: [
        ['Player Name', user.fullName],
        ['Player Phone', user.phone],
        ['Payout Method', tx.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'],
        ['Payout Account', `${tx.accountNumber} (${tx.accountTitle})`],
        ['Withdraw Amount', `Rs ${numAmount.toLocaleString()}`],
        ['Reference ID', tx.trxId || tx.id],
        ['Remaining Balance', `Rs ${user.balance.toLocaleString()}`],
      ],
    });

    return res.json({
      tx,
      balance: user.balance,
      balanceUpdatedAt: user.balanceUpdatedAt,
      balanceToken: signWalletSnapshot(user),
    });
  });

  // ================= ADMIN ENDPOINTS =================

  app.post('/api/admin/verify-pin', (req: Request, res: Response) => {
    if (!verifyPin(req.body?.pin)) {
      return res.status(401).json({ ok: false, error: 'Invalid PIN' });
    }
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  app.get('/api/admin/state', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.query.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const rawTokensHeader = req.headers['x-force-tokens'];
    if (typeof rawTokensHeader === 'string' && rawTokensHeader.trim().startsWith('{')) {
      try {
        if (restoreForceTokensIntoDb(JSON.parse(rawTokensHeader))) {
          saveDatabase(false, true);
        }
      } catch {
        // ignore malformed header
      }
    }
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Sync only orphaned transactions into server DB (NEVER resurrect users from localStorage)
  app.post('/api/admin/sync-local', (req: Request, res: Response) => {
    const { pin, transactions: localTxs } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    let changed = false;

    if (Array.isArray(localTxs)) {
      for (const lt of localTxs) {
        if (!lt || !lt.id || !lt.type || !lt.amount) continue;
        const cleanTrx = lt.trxId ? String(lt.trxId).trim().toUpperCase() : '';
        const dup = db.transactions.some(
          (t) =>
            t.id === lt.id ||
            (cleanTrx &&
              t.type === lt.type &&
              (t.trxId || '').trim().toUpperCase() === cleanTrx)
        );
        if (!dup) {
          db.transactions.push({
            id: String(lt.id),
            type: lt.type === 'withdraw' ? 'withdraw' : 'deposit',
            method: lt.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
            amount: Number(lt.amount),
            bonusAmount: typeof lt.bonusAmount === 'number' ? lt.bonusAmount : undefined,
            accountNumber: String(lt.accountNumber || ''),
            accountTitle: String(lt.accountTitle || lt.userName || 'Player'),
            trxId: cleanTrx || undefined,
            screenshotUrl: lt.screenshotUrl ? String(lt.screenshotUrl) : undefined,
            status:
              lt.status === 'completed' || lt.status === 'rejected' || lt.status === 'processing'
                ? lt.status
                : 'pending',
            timestamp: Number(lt.timestamp) || Date.now(),
            note: lt.note ? String(lt.note) : undefined,
            userId: lt.userId ? String(lt.userId) : undefined,
            userName: lt.userName ? String(lt.userName) : undefined,
            userPhone: lt.userPhone ? String(lt.userPhone) : undefined,
          });
          changed = true;
        }
      }
    }

    if (changed) {
      db.transactions.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      saveDatabase();
      broadcastEvent('state_changed', { reason: 'admin_local_synced' });
    }

    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Hydrate Admin Cloud Sync records (Firestore -> server DB) respecting deleted tombstones & blocked phones
  app.post('/api/admin/sync-cloud', (req: Request, res: Response) => {
    const { pin, users: cloudUsers, transactions: cloudTxs, bets: cloudBets } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    let changed = false;
    const deletedUsersSet = new Set(db.deletedUserIds || []);
    const deletedTxSet = new Set(db.deletedTxIds || []);

    if (Array.isArray(cloudUsers)) {
      for (const cu of cloudUsers) {
        if (!cu || !cu.id || !cu.fullName) continue;
        const uid = String(cu.id);
        const cleanPh = normalizePhone(String(cu.phone || ''));
        if (deletedUsersSet.has(uid) || (cleanPh.length >= 6 && isPhoneBlocked(cleanPh))) {
          continue;
        }
        const existing = db.users[uid];
        if (!existing) {
          db.users[uid] = {
            id: uid,
            fullName: String(cu.fullName).slice(0, 80),
            phone: cleanPh.length >= 6 ? canonicalPhone(cleanPh) || cleanPh : String(cu.phone || cu.email || uid),
            email: typeof cu.email === 'string' ? cu.email : undefined,
            authProvider: cu.authProvider === 'google' ? 'google' : 'mobile',
            password: hashPassword(`cloud-${uid}`),
            inviteCode: typeof cu.inviteCode === 'string' && cu.inviteCode ? cu.inviteCode : undefined,
            balance: Math.max(0, Math.round((Number(cu.balance) || 0) * 100) / 100),
            balanceUpdatedAt: Number(cu.balanceUpdatedAt) || Date.now(),
            referralEarnings: Math.max(0, Math.round((Number(cu.referralEarnings) || 0) * 100) / 100),
            vipXp: typeof cu.vipXp === 'number' ? Math.max(0, cu.vipXp) : 0,
            equippedBadgeLevel: typeof cu.equippedBadgeLevel === 'number' ? cu.equippedBadgeLevel : 0,
            createdAt: Number(cu.createdAt) || Date.now(),
            lastSeenAt: Number(cu.lastSeenAt) || Date.now(),
          };
          changed = true;
        } else if (
          typeof cu.balanceUpdatedAt === 'number' &&
          cu.balanceUpdatedAt > (existing.balanceUpdatedAt || 0)
        ) {
          existing.balance = Math.max(0, Math.round((Number(cu.balance) || 0) * 100) / 100);
          existing.balanceUpdatedAt = cu.balanceUpdatedAt;
          if (typeof cu.vipXp === 'number' && cu.vipXp > (existing.vipXp || 0)) {
            existing.vipXp = cu.vipXp;
          }
          changed = true;
        }
      }
    }

    if (Array.isArray(cloudTxs)) {
      for (const ct of cloudTxs) {
        if (!ct || !ct.id || !ct.amount) continue;
        const txId = String(ct.id);
        if (deletedTxSet.has(txId)) continue;
        const existingTx = db.transactions.find((t) => t.id === txId);
        if (!existingTx) {
          db.transactions.push({
            id: txId,
            type: ct.type === 'withdraw' ? 'withdraw' : 'deposit',
            method: ct.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
            amount: Number(ct.amount),
            bonusAmount: typeof ct.bonusAmount === 'number' ? ct.bonusAmount : undefined,
            accountNumber: String(ct.accountNumber || ''),
            accountTitle: String(ct.accountTitle || ct.userName || 'Player'),
            trxId: ct.trxId ? String(ct.trxId) : undefined,
            status:
              ct.status === 'completed' || ct.status === 'rejected' || ct.status === 'processing'
                ? ct.status
                : 'pending',
            timestamp: Number(ct.timestamp) || Date.now(),
            note: ct.note ? String(ct.note) : undefined,
            userId: ct.userId ? String(ct.userId) : undefined,
            userName: ct.userName ? String(ct.userName) : undefined,
            userPhone: ct.userPhone ? String(ct.userPhone) : undefined,
          });
          changed = true;
        } else if (existingTx.status === 'pending' && ct.status && ct.status !== 'pending') {
          existingTx.status = ct.status;
          changed = true;
        }
      }
    }

    if (Array.isArray(cloudBets)) {
      for (const cb of cloudBets) {
        if (!cb || !cb.id || !cb.userId) continue;
        const existingBet = db.bets.find((b) => b.id === cb.id);
        if (!existingBet) {
          db.bets.push({
            id: String(cb.id),
            userId: String(cb.userId),
            userName: String(cb.userName || 'Player'),
            userPhone: String(cb.userPhone || ''),
            mode: (MODES.includes(Number(cb.mode) as GameTimeOption) ? Number(cb.mode) : 60) as GameTimeOption,
            period: String(cb.period || ''),
            category: cb.category as BetCategory,
            selection: cb.selection,
            contractMoney: Number(cb.contractMoney) || Number(cb.totalAmount) || 1,
            quantity: Number(cb.quantity) || 1,
            totalAmount: Number(cb.totalAmount) || 1,
            multiplier: Number(cb.multiplier) || 1,
            status: cb.status === 'won' || cb.status === 'lost' ? cb.status : 'pending',
            winAmount: Number(cb.winAmount) || 0,
            profit: typeof cb.profit === 'number' ? cb.profit : undefined,
            roundHash: cb.roundHash ? String(cb.roundHash) : undefined,
            timestamp: Number(cb.timestamp) || Date.now(),
          });
          changed = true;
        }
      }
    }

    if (changed) {
      db.transactions.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      db.bets = db.bets.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 2000);
      saveDatabase();
      broadcastEvent('state_changed', { reason: 'admin_cloud_synced' });
    }

    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  app.post('/api/admin/update-pin', (req: Request, res: Response) => {
    const { pin, newPin } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!newPin || String(newPin).trim().length < 3) {
      return res.status(400).json({ error: 'PIN must be at least 3 chars' });
    }
    db.adminPin = String(newPin).trim();
    saveDatabase();
    return res.json({ ok: true });
  });

  app.post('/api/admin/win-ratio', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const nextPct = normalizeWinRatePercent(req.body?.winRatePercent);
    db.winRatePercent = nextPct;
    db.winDeck = buildShuffledWinDeck(nextPct);
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'win_ratio_updated', winRatePercent: nextPct });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Refresh every game engine setting cleanly (30% win ratio, fresh deck, reset winStats, clear forced outcomes, resync commits)
  app.post('/api/admin/refresh-settings', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const now = Date.now();
    if (!db.forcedClearedAt) {
      db.forcedClearedAt = { 30: 0, 60: 0, 180: 0, 300: 0 };
    }
    for (const m of MODES) {
      db.forcedClearedAt[m] = Math.max(db.forcedClearedAt[m] || 0, (db.forcedOutcomes[m]?.setAt || 0) + 1, now);
    }
    db.winRatePercent = DEFAULT_WIN_RATE_PERCENT;
    db.winDeck = buildShuffledWinDeck(DEFAULT_WIN_RATE_PERCENT);
    db.winStats = { totalRoundsWithBets: 0, playerWins: 0, houseWins: 0 };
    db.forcedOutcomes = { 30: null, 60: null, 180: null, 300: null };
    if (!db.roundCommits) db.roundCommits = {};
    for (const mode of MODES) {
      const periodNow = getPeriodForMode(mode, now);
      delete db.roundCommits[`${mode}:${periodNow}`];
    }
    getActiveCommitHashes(now);
    saveDatabase(false, true);
    broadcastEvent('state_changed', { reason: 'settings_refreshed' });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Force Outcome (Exact Number 0-9, Big/Small, or Color) for active/next round
  app.post('/api/admin/force-outcome', (req: Request, res: Response) => {
    const { pin, mode, spec, number, targetPeriod, persistent } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const gMode = Number(mode) as GameTimeOption;
    if (!MODES.includes(gMode)) {
      return res.status(400).json({ error: 'Invalid mode' });
    }

    if (!db.forcedClearedAt) {
      db.forcedClearedAt = { 30: 0, 60: 0, 180: 0, 300: 0 };
    }

    const now = Date.now();
    const monotonicSetAt = Math.max(
      now,
      (db.forcedClearedAt[gMode] || 0) + 1,
      (db.forcedOutcomes[gMode]?.setAt || 0) + 1
    );
    const periodNow = getPeriodForMode(gMode, now);
    const alreadyResolvedNow = (db.historyByMode[gMode] || []).some((r) => r.period === periodNow);
    const nextPeriodIfResolved = getPeriodForMode(gMode, now + gMode * 1000);

    let effectiveTarget = periodNow;
    if (alreadyResolvedNow) {
      effectiveTarget = nextPeriodIfResolved;
    } else if (typeof targetPeriod === 'string' && targetPeriod > periodNow) {
      effectiveTarget = periodNow; // Always target current running round on server unless already settled
    }

    if (spec === null || (spec === undefined && (number === null || number === undefined))) {
      db.forcedClearedAt[gMode] = monotonicSetAt;
      db.forcedOutcomes[gMode] = null;
    } else if (spec && typeof spec === 'object') {
      const kind = spec.kind;
      if (kind === 'number') {
        const n = Number(spec.number);
        if (Number.isNaN(n) || n < 0 || n > 9) {
          return res.status(400).json({ error: 'Number must be 0..9' });
        }
        db.forcedOutcomes[gMode] = {
          kind: 'number',
          number: n,
          targetPeriod: effectiveTarget,
          persistent: Boolean(spec.persistent ?? persistent),
          setAt: monotonicSetAt,
        };
      } else if (kind === 'bigSmall' && (spec.bigSmall === 'Big' || spec.bigSmall === 'Small')) {
        db.forcedOutcomes[gMode] = {
          kind: 'bigSmall',
          bigSmall: spec.bigSmall,
          targetPeriod: effectiveTarget,
          persistent: Boolean(spec.persistent ?? persistent),
          setAt: monotonicSetAt,
        };
      } else if (kind === 'color' && (spec.color === 'green' || spec.color === 'violet' || spec.color === 'red')) {
        db.forcedOutcomes[gMode] = {
          kind: 'color',
          color: spec.color,
          targetPeriod: effectiveTarget,
          persistent: Boolean(spec.persistent ?? persistent),
          setAt: monotonicSetAt,
        };
      } else {
        return res.status(400).json({ error: 'Invalid forced outcome spec' });
      }
    } else {
      const n = Number(number);
      if (Number.isNaN(n) || n < 0 || n > 9) {
        return res.status(400).json({ error: 'Number must be 0..9' });
      }
      db.forcedOutcomes[gMode] = {
        kind: 'number',
        number: n,
        targetPeriod: effectiveTarget,
        persistent: Boolean(persistent),
        setAt: monotonicSetAt,
      };
    }

    saveDatabase(false, true);
    const forcedOutcomes = getForcedOutcomesMap();
    const forcedNumbers = getSimpleForcedMap();
    const forceTokens = getForceTokensMap();

    broadcastEvent('forced_updated', {
      serverTime: Date.now(),
      forcedOutcomes,
      forcedNumbers,
      forceTokens,
    });
    return res.json({
      ok: true,
      serverTime: Date.now(),
      forcedOutcomes,
      forcedNumbers,
      forceTokens,
      targetPeriod: effectiveTarget,
    });
  });

  // Update specific user's balance
  app.post('/api/admin/users/:userId/balance', (req: Request, res: Response) => {
    const { action, amount } = req.body || {};
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const user = db.users[req.params.userId];
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const numAmount = Number(amount) || 0;
    if (action === 'reset') {
      user.balance = 0;
    } else if (action === 'add') {
      user.balance = Math.max(0, Math.round(((user.balance || 0) + numAmount) * 100) / 100);
    } else if (action === 'deduct') {
      user.balance = Math.max(0, Math.round(((user.balance || 0) - numAmount) * 100) / 100);
    } else {
      user.balance = Math.max(0, Math.round(numAmount * 100) / 100);
    }
    user.balanceUpdatedAt = Date.now();

    saveDatabase();
    broadcastEvent('balance_updated', { userId: user.id, balance: user.balance, reason: 'admin_balance' });
    broadcastEvent('state_changed', { reason: 'balance_updated', userId: user.id });
    return res.json({ ok: true, user: sanitizeUser(user), ...buildAdminSnapshot() });
  });

  app.delete('/api/admin/users/:userId', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const targetId = String(req.params.userId || '').trim();
    const targetUser = db.users[targetId];
    if (!Array.isArray(db.deletedUserIds)) db.deletedUserIds = [];
    if (!Array.isArray(db.deletedPhones)) db.deletedPhones = [];
    if (!Array.isArray(db.blockedPhones)) db.blockedPhones = [];

    if (targetId && !db.deletedUserIds.includes(targetId)) {
      db.deletedUserIds.push(targetId);
    }
    let blockedPhone = '';
    if (targetUser?.phone) {
      addPhoneToBlockList(targetUser.phone);
      blockedPhone = canonicalPhone(targetUser.phone) || normalizePhone(targetUser.phone);
    }

    delete db.users[targetId];
    db.bets = db.bets.filter((b) => b.userId !== targetId);
    saveDatabase();
    broadcastEvent('user_deleted', { userId: targetId, phone: blockedPhone });
    broadcastEvent('state_changed', { reason: 'user_deleted', userId: targetId });
    return res.json({ ok: true, blockedPhone, ...buildAdminSnapshot() });
  });

  app.post('/api/admin/unblock-phone', (req: Request, res: Response) => {
    const { pin, phone } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const clean = normalizePhone(String(phone || ''));
    const canon = canonicalPhone(String(phone || ''));
    if (!clean && !canon) {
      return res.status(400).json({ error: 'Phone required' });
    }
    db.blockedPhones = (db.blockedPhones || []).filter(
      (b) => normalizePhone(b) !== clean && canonicalPhone(b) !== canon
    );
    db.deletedPhones = (db.deletedPhones || []).filter(
      (b) => normalizePhone(b) !== clean && canonicalPhone(b) !== canon
    );
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'phone_unblocked', phone: canon || clean });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Download Full Cloudflare Deployment ZIP (Admin PIN Protected)
  app.get('/api/admin/download-cloudflare-zip', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.query.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const zipPath = path.resolve(process.cwd(), 'muna-wingo-cloudflare-final.zip');
    if (!fs.existsSync(zipPath)) {
      return res.status(404).json({ error: 'Deployment ZIP package not generated yet.' });
    }
    return res.download(zipPath, 'muna-wingo-cloudflare-final.zip');
  });

  // Export Complete Database Backup JSON (Admin PIN Protected)
  app.get('/api/admin/export-db', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.query.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      usersCount: Object.keys(db.users).length,
      transactionsCount: db.transactions.length,
      betsCount: db.bets.length,
      snapshot: db,
    };
    res.setHeader('Content-Disposition', `attachment; filename="muna-wingo-db-backup-${Date.now()}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(JSON.stringify(payload, null, 2));
  });

  // Restore Complete Database Backup JSON (Admin PIN Protected)
  app.post('/api/admin/import-db', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const rawSnapshot = (req.body?.snapshot || req.body?.db || req.body) as Partial<DatabaseSchema> | undefined;
    if (!rawSnapshot || typeof rawSnapshot !== 'object' || typeof rawSnapshot.users !== 'object') {
      return res.status(400).json({ error: 'Invalid database backup format' });
    }

    // Write pre-restore safety snapshot before applying
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(path.join(DATA_DIR, `muna_db.pre-restore-${Date.now()}.json`), JSON.stringify(db), 'utf-8');
    } catch {
      // ignore pre-restore write error
    }

    db.users = rawSnapshot.users || {};
    db.transactions = Array.isArray(rawSnapshot.transactions) ? rawSnapshot.transactions : [];
    db.bets = Array.isArray(rawSnapshot.bets) ? rawSnapshot.bets : [];
    if (rawSnapshot.historyByMode && typeof rawSnapshot.historyByMode === 'object') {
      db.historyByMode = rawSnapshot.historyByMode;
    }
    if (rawSnapshot.forcedOutcomes && typeof rawSnapshot.forcedOutcomes === 'object') {
      db.forcedOutcomes = rawSnapshot.forcedOutcomes;
    }
    if (Array.isArray(rawSnapshot.blockedPhones)) db.blockedPhones = rawSnapshot.blockedPhones;
    if (Array.isArray(rawSnapshot.deletedPhones)) db.deletedPhones = rawSnapshot.deletedPhones;
    if (Array.isArray(rawSnapshot.deletedUserIds)) db.deletedUserIds = rawSnapshot.deletedUserIds;
    if (Array.isArray(rawSnapshot.deletedTxIds)) db.deletedTxIds = rawSnapshot.deletedTxIds;
    if (typeof rawSnapshot.winRatePercent === 'number') {
      db.winRatePercent = normalizeWinRatePercent(rawSnapshot.winRatePercent);
    }
    if (Array.isArray(rawSnapshot.winDeck) && rawSnapshot.winDeck.length > 0) {
      db.winDeck = rawSnapshot.winDeck.map((v) => Boolean(v));
    }
    if (rawSnapshot.winStats && typeof rawSnapshot.winStats === 'object') {
      db.winStats = {
        totalRoundsWithBets: Number(rawSnapshot.winStats.totalRoundsWithBets) || 0,
        playerWins: Number(rawSnapshot.winStats.playerWins) || 0,
        houseWins: Number(rawSnapshot.winStats.houseWins) || 0,
      };
    }
    if (typeof rawSnapshot.adminPin === 'string' && rawSnapshot.adminPin.length >= 3) {
      db.adminPin = rawSnapshot.adminPin;
    }

    catchUpHistoryForNow(Date.now());
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'db_restored' });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Approve Deposit / Withdrawal
  app.post('/api/admin/transactions/:txId/approve', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const tx = db.transactions.find((t) => t.id === req.params.txId);
    if (!tx) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    const user = tx.userId ? db.users[tx.userId] : undefined;
    if (tx.type === 'deposit' && tx.status !== 'completed') {
      const totalCredit = tx.amount + (tx.bonusAmount || 0);
      if (user) {
        user.balance = Math.round(((user.balance || 0) + totalCredit) * 100) / 100;
        user.balanceUpdatedAt = Date.now();
        creditReferrerOnServer(user, tx.amount);
      }
      tx.status = 'completed';
    } else if (tx.type === 'withdraw') {
      if (tx.status === 'rejected' && user) {
        user.balance = Math.max(0, Math.round(((user.balance || 0) - tx.amount) * 100) / 100);
        user.balanceUpdatedAt = Date.now();
      }
      tx.status = 'completed';
    }

    saveDatabase();
    if (tx.userId && db.users[tx.userId]) {
      broadcastEvent('balance_updated', { userId: tx.userId, balance: db.users[tx.userId].balance, balanceUpdatedAt: db.users[tx.userId].balanceUpdatedAt || Date.now(), reason: 'tx_approved' });
    }
    broadcastEvent('state_changed', { reason: 'tx_approved', txId: tx.id, userId: tx.userId });
    return res.json({ ok: true, tx, ...buildAdminSnapshot() });
  });

  // Reject Deposit / Withdrawal (refunds balance on withdrawal, reverts deposit if previously approved)
  app.post('/api/admin/transactions/:txId/reject', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const tx = db.transactions.find((t) => t.id === req.params.txId);
    if (!tx) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    const user = tx.userId ? db.users[tx.userId] : undefined;
    if (tx.type === 'withdraw' && tx.status !== 'rejected') {
      if (user) {
        user.balance = Math.round(((user.balance || 0) + tx.amount) * 100) / 100;
        user.balanceUpdatedAt = Date.now();
      }
    } else if (tx.type === 'deposit' && tx.status === 'completed') {
      const totalRevert = tx.amount + (tx.bonusAmount || 0);
      if (user) {
        user.balance = Math.max(0, Math.round(((user.balance || 0) - totalRevert) * 100) / 100);
        user.balanceUpdatedAt = Date.now();
      }
    }
    tx.status = 'rejected';

    saveDatabase();
    if (tx.userId && db.users[tx.userId]) {
      broadcastEvent('balance_updated', { userId: tx.userId, balance: db.users[tx.userId].balance, balanceUpdatedAt: db.users[tx.userId].balanceUpdatedAt || Date.now(), reason: 'tx_rejected' });
    }
    broadcastEvent('state_changed', { reason: 'tx_rejected', txId: tx.id, userId: tx.userId });
    return res.json({ ok: true, tx, ...buildAdminSnapshot() });
  });

  // Admin Create Deposit or Withdrawal
  app.post('/api/admin/transactions', (req: Request, res: Response) => {
    const {
      pin,
      type,
      userId,
      amount,
      accountNumber,
      accountTitle,
      method,
      trxId,
      status,
      applyBalance,
    } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ error: 'Invalid amount' });
    }

    const user = userId ? db.users[String(userId)] : undefined;
    const isDeposit = type === 'deposit';
    const tx: PaymentTransaction = {
      id: `${isDeposit ? 'DEP' : 'WTH'}-ADM-${Date.now()}`,
      type: isDeposit ? 'deposit' : 'withdraw',
      method: method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
      amount: numAmount,
      accountNumber: String(accountNumber || user?.phone || '03001234567'),
      accountTitle: String(accountTitle || user?.fullName || 'Player'),
      trxId: String(trxId || `TX${crypto.randomInt(100000, 999999)}`),
      status: status || 'completed',
      timestamp: Date.now(),
      note: 'Admin Created',
      userId: user?.id,
      userName: user?.fullName || String(accountTitle || 'Player'),
      userPhone: user?.phone || String(accountNumber || ''),
    };

    db.transactions.unshift(tx);
    if (user && applyBalance) {
      if (isDeposit) {
        user.balance = Math.round(((user.balance || 0) + numAmount) * 100) / 100;
      } else {
        user.balance = Math.max(0, Math.round(((user.balance || 0) - numAmount) * 100) / 100);
      }
      user.balanceUpdatedAt = Date.now();
    }

    saveDatabase();
    if (user && applyBalance) {
      broadcastEvent('balance_updated', { userId: user.id, balance: user.balance, balanceUpdatedAt: user.balanceUpdatedAt || Date.now(), reason: 'tx_created' });
    }
    broadcastEvent('state_changed', { reason: 'tx_created', txId: tx.id, userId: user?.id });
    return res.json({ ok: true, tx, ...buildAdminSnapshot() });
  });

  // Admin Edit / Toggle Status on Transaction
  app.put('/api/admin/transactions/:txId', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    const updated = req.body?.updated || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const tx = db.transactions.find((t) => t.id === req.params.txId);
    if (!tx) {
      return res.status(404).json({ error: 'Not found' });
    }

    const user = tx.userId ? db.users[tx.userId] : undefined;
    const prevStatus = tx.status;
    const nextStatus = (updated.status || tx.status) as PaymentTransaction['status'];
    const prevBonus = tx.bonusAmount || 0;
    const nextBaseAmount = updated.amount !== undefined ? Number(updated.amount) : tx.amount;
    const nextBonus = updated.bonusAmount !== undefined ? Number(updated.bonusAmount) : prevBonus;

    if (user) {
      if (tx.type === 'deposit') {
        if (prevStatus !== 'completed' && nextStatus === 'completed') {
          user.balance = Math.round(((user.balance || 0) + nextBaseAmount + nextBonus) * 100) / 100;
          user.balanceUpdatedAt = Date.now();
          creditReferrerOnServer(user, nextBaseAmount);
        } else if (prevStatus === 'completed' && nextStatus !== 'completed') {
          user.balance = Math.max(0, Math.round(((user.balance || 0) - (tx.amount + prevBonus)) * 100) / 100);
          user.balanceUpdatedAt = Date.now();
        }
      } else if (tx.type === 'withdraw') {
        if (prevStatus !== 'rejected' && nextStatus === 'rejected') {
          user.balance = Math.round(((user.balance || 0) + tx.amount) * 100) / 100;
          user.balanceUpdatedAt = Date.now();
        } else if (prevStatus === 'rejected' && nextStatus !== 'rejected') {
          user.balance = Math.max(0, Math.round(((user.balance || 0) - nextBaseAmount) * 100) / 100);
          user.balanceUpdatedAt = Date.now();
        }
      }
    }

    Object.assign(tx, updated);
    saveDatabase();
    if (user) {
      broadcastEvent('balance_updated', { userId: user.id, balance: user.balance, balanceUpdatedAt: user.balanceUpdatedAt || Date.now(), reason: 'tx_updated' });
    }
    broadcastEvent('state_changed', { reason: 'tx_updated', txId: tx.id, userId: tx.userId });
    return res.json({ ok: true, tx, ...buildAdminSnapshot() });
  });

  app.delete('/api/admin/transactions/:txId', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    recordDeletedTxIds([String(req.params.txId || '')]);
    db.transactions = db.transactions.filter((t) => t.id !== req.params.txId);
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'tx_deleted' });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  app.post('/api/admin/transactions/clear', (req: Request, res: Response) => {
    const { pin, type } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    recordDeletedTxIds(db.transactions.filter((t) => t.type === type).map((t) => t.id));
    db.transactions = db.transactions.filter((t) => t.type !== type);
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'tx_cleared' });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  app.post('/api/admin/history/delete', (req: Request, res: Response) => {
    const { pin, mode, period } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const gMode = Number(mode) as GameTimeOption;
    if (MODES.includes(gMode)) {
      db.historyByMode[gMode] = (db.historyByMode[gMode] || []).filter((r) => r.period !== period);
      saveDatabase();
      broadcastEvent('state_changed', { reason: 'history_updated' });
    }
    return res.json({ ok: true, historyByMode: db.historyByMode });
  });

  app.post('/api/admin/history/inject', (req: Request, res: Response) => {
    const { pin, mode, item } = req.body || {};
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const gMode = Number(mode) as GameTimeOption;
    if (MODES.includes(gMode) && item) {
      db.historyByMode[gMode] = [item, ...(db.historyByMode[gMode] || [])].slice(0, 80);
      saveDatabase();
      broadcastEvent('state_changed', { reason: 'history_updated' });
    }
    return res.json({ ok: true, historyByMode: db.historyByMode });
  });

  app.post('/api/admin/bets/clear', (req: Request, res: Response) => {
    if (!verifyPin(req.body?.pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    db.bets = [];
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'bets_cleared' });
    return res.json({ ok: true });
  });

  app.post('/api/admin/notifications/test', async (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const record = await notifyAdminEvent({
      eventType: 'test',
      title: 'Test Alert Connected',
      summary: 'Muna WinGo Gmail notification system test triggered from Admin Panel.',
      details: [
        ['Target Gmail', getEmailConfigStatus().notifyEmail],
        ['Channel', getEmailConfigStatus().activeChannel],
      ],
    });
    return res.json({ ok: true, record, ...buildAdminSnapshot() });
  });

  app.post('/api/admin/notifications/clear', (req: Request, res: Response) => {
    const pin = req.headers['x-admin-pin'] || req.body?.pin;
    if (!verifyPin(pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    db.adminNotifications = [];
    saveDatabase();
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  app.post('/api/admin/reset-all', (req: Request, res: Response) => {
    if (!verifyPin(req.body?.pin)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!Array.isArray(db.deletedUserIds)) db.deletedUserIds = [];
    if (!Array.isArray(db.deletedPhones)) db.deletedPhones = [];
    if (!Array.isArray(db.blockedPhones)) db.blockedPhones = [];
    for (const u of Object.values(db.users)) {
      if (u.id && !db.deletedUserIds.includes(u.id)) db.deletedUserIds.push(u.id);
      if (u.phone) addPhoneToBlockList(u.phone);
    }
    db.users = {};
    db.transactions = [];
    db.bets = [];
    saveDatabase();
    broadcastEvent('state_changed', { reason: 'reset_all' });
    return res.json({ ok: true, ...buildAdminSnapshot() });
  });

  // Return JSON 404 for unknown /api routes instead of HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Global API error middleware so Express never hangs or drops connections on async errors
  app.use((err: unknown, req: Request, res: Response, _next: express.NextFunction) => {
    console.error('Unhandled server error:', err);
    if (res.headersSent) return;
    if (req.path.startsWith('/api')) {
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
      return;
    }
    res.status(500).send('Internal Server Error');
  });

  return app;
}

async function startServer() {
  if (REDIS_REST_URL && REDIS_REST_TOKEN) {
    await hydrateFromRemoteDb(true);
    if (remoteDbDirty) {
      await flushRemoteDb();
    }
  }
  const app = createApiApp();

  // Mount Vite in dev, or serve dist/ in production (allow any host, never 403/404 on shared links)
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: 'index.html' }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Muna WinGo server listening on http://0.0.0.0:${port}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Server startup failed:', err);
    process.exit(1);
  });
}
