import { BigSmallType, ColorType, DrawResult, UserBet, GameTimeOption, BetCategory } from '../types/game';

export function getColorsForNumber(num: number): ColorType[] {
  if (num === 0) return ['red', 'violet'];
  if (num === 5) return ['green', 'violet'];
  if ([1, 3, 7, 9].includes(num)) return ['green'];
  return ['red'];
}

export function getBigSmallForNumber(num: number): BigSmallType {
  return num >= 5 ? 'Big' : 'Small';
}

/**
 * Stake-Tiered WinGo Payout Table:
 * - Stakes < Rs 100 (e.g. Rs 10): 5% fee -> 2X bets pay 1.90X (Rs 10 -> Rs 19 return, Rs 9 profit)
 *   • Green/Red full: 1.90X | Split (0/5): 1.425X | Violet: 4.275X | Number (0-9): 8.55X | Big/Small: 1.90X
 * - Stakes >= Rs 100 (e.g. Rs 100, Rs 1000): 2% fee -> 2X bets pay 1.96X (Rs 100 -> Rs 196, Rs 1000 -> Rs 1960)
 *   • Green/Red full: 1.96X | Split (0/5): 1.47X  | Violet: 4.41X  | Number (0-9): 8.82X | Big/Small: 1.96X
 */
export function getPayoutRatesForStake(totalAmount: number): {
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

export function getTwoXRateForStake(totalAmount: number): number {
  return getPayoutRatesForStake(totalAmount).twoX;
}

export function getEstimatedReturnAndProfit(
  category: BetCategory,
  selection: string | number,
  totalAmount: number
): { totalReturn: number; netProfit: number } {
  const rates = getPayoutRatesForStake(totalAmount);
  let effectiveRate = rates.twoX;
  if (category === 'bigSmall') {
    effectiveRate = rates.twoX;
  } else if (category === 'color' && selection === 'violet') {
    effectiveRate = rates.violet;
  } else if (category === 'number') {
    effectiveRate = rates.number;
  }

  const totalReturn = Math.round(totalAmount * effectiveRate * 100) / 100;
  const netProfit = Math.round((totalReturn - totalAmount) * 100) / 100;
  return { totalReturn, netProfit };
}

export function calculateBetWin(
  bet: UserBet,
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

function getCryptoRandom(): number {
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

export function generateSingleDrawResult(
  period: string,
  timestamp: number = Date.now()
): DrawResult {
  const number = Math.floor(getCryptoRandom() * 10);
  return {
    period,
    number,
    bigSmall: getBigSmallForNumber(number),
    colors: getColorsForNumber(number),
    timestamp
  };
}

/**
 * Offline fallback draw generator (authoritative server uses 30% player win / 70% house profit ratio).
 */
export function generateStrategicDrawResult(
  period: string,
  activeBets: UserBet[],
  _recentHistory: DrawResult[] = [],
  timestamp: number = Date.now()
): DrawResult {
  const mode = activeBets[0]?.mode || 60;
  const number = deterministicNumberForSeed(`${mode}:${period}`);
  return {
    period,
    number,
    bigSmall: getBigSmallForNumber(number),
    colors: getColorsForNumber(number),
    timestamp,
  };
}

let serverTimeOffsetMs = 0;
let bestClockRttMs = Infinity;
let hasClockCalibration = false;
let clockResyncEpoch = 0;
let lastClockJumpMs = 0;
let lastClockCalibratedAt = 0;
let inflightClockCalibration: Promise<boolean> | null = null;

export function getClockSyncState() {
  return {
    offsetMs: serverTimeOffsetMs,
    rttMs: bestClockRttMs,
    calibrated: hasClockCalibration,
    resyncEpoch: clockResyncEpoch,
    lastJumpMs: lastClockJumpMs,
    lastCalibratedAt: lastClockCalibratedAt,
  };
}

export function setServerTimeOffset(serverTime: number, rttMs?: number) {
  if (typeof serverTime !== 'number' || !Number.isFinite(serverTime) || serverTime <= 1_000_000_000_000) {
    return;
  }

  const nowLocal = Date.now();
  const hasMeasuredRtt = typeof rttMs === 'number' && Number.isFinite(rttMs) && rttMs >= 0;

  // Never let unmeasured timestamps (e.g., buffered SSE events) overwrite an RTT-calibrated clock
  if (!hasMeasuredRtt) {
    if (hasClockCalibration) {
      return;
    }
    const candidateOffset = serverTime - nowLocal;
    lastClockJumpMs = Math.abs(candidateOffset - serverTimeOffsetMs);
    serverTimeOffsetMs = candidateOffset;
    if (lastClockJumpMs >= 1200) {
      clockResyncEpoch += 1;
    }
    lastClockCalibratedAt = nowLocal;
    return;
  }

  // Reject noisy high-latency probes once we already have a good calibration
  if (hasClockCalibration && rttMs > 1800) {
    return;
  }

  // Midpoint NTP estimate: server timestamp was generated ~halfway through the RTT
  const clampedRtt = Math.min(rttMs, 1800);
  const estimatedServerNow = serverTime + clampedRtt / 2;
  const candidateOffset = estimatedServerNow - nowLocal;
  const delta = Math.abs(candidateOffset - serverTimeOffsetMs);

  // Relax bestClockRttMs slightly over time so changing networks (WiFi -> 4G) can recalibrate
  const staleBestRtt =
    nowLocal - lastClockCalibratedAt > 45_000
      ? Math.max(bestClockRttMs, clampedRtt)
      : bestClockRttMs;

  if (!hasClockCalibration) {
    lastClockJumpMs = delta;
    serverTimeOffsetMs = candidateOffset;
    bestClockRttMs = clampedRtt;
    hasClockCalibration = true;
    lastClockCalibratedAt = nowLocal;
    if (delta >= 1200) {
      clockResyncEpoch += 1;
    }
    return;
  }

  // Accept update if latency is comparable/better or if phone clock drifted noticeably
  if (clampedRtt <= Math.max(220, staleBestRtt * 1.6) || delta >= 900) {
    if (delta >= 1200) {
      lastClockJumpMs = delta;
      serverTimeOffsetMs = candidateOffset;
      clockResyncEpoch += 1;
    } else if (clampedRtt <= staleBestRtt) {
      serverTimeOffsetMs = serverTimeOffsetMs * 0.35 + candidateOffset * 0.65;
    } else {
      serverTimeOffsetMs = serverTimeOffsetMs * 0.65 + candidateOffset * 0.35;
    }
    bestClockRttMs = Math.min(staleBestRtt, clampedRtt);
    lastClockCalibratedAt = nowLocal;
  }
}

export async function calibrateServerClock(
  apiUrlFn: (path: string) => string = (p) => p
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return false;
  }
  if (inflightClockCalibration) {
    return inflightClockCalibration;
  }

  inflightClockCalibration = (async () => {
    const probeTimeEndpoint = async (): Promise<{ serverTime: number; rtt: number } | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const t0 = performance.now();
      try {
        const res = await fetch(apiUrlFn(`/api/time?_t=${Date.now()}`), {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        const t1 = performance.now();
        const rtt = Math.max(0, t1 - t0);
        if (!res.ok) return null;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => null)) as { serverTime?: unknown } | null;
          if (data && typeof data.serverTime === 'number' && Number.isFinite(data.serverTime)) {
            return { serverTime: data.serverTime, rtt };
          }
        }
        const xTime = Number(res.headers.get('x-server-time') || '');
        if (Number.isFinite(xTime) && xTime > 1_000_000_000_000) {
          return { serverTime: xTime, rtt };
        }
        const dateHeader = res.headers.get('date');
        if (dateHeader) {
          const parsed = Date.parse(dateHeader);
          if (Number.isFinite(parsed) && parsed > 1_000_000_000_000) {
            return { serverTime: parsed + 500, rtt };
          }
        }
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      const sample1 = await probeTimeEndpoint();
      if (sample1) {
        let best = sample1;
        // Take a second quick refinement sample if the first probe hit cold-start latency
        if (sample1.rtt > 140 || !hasClockCalibration) {
          const sample2 = await probeTimeEndpoint();
          if (sample2 && sample2.rtt < best.rtt) {
            best = sample2;
          }
        }
        setServerTimeOffset(best.serverTime, best.rtt);
        return true;
      }

      // Fallback for pure static hosts without /api/time: sync to CDN UTC Date header
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const t0 = performance.now();
      try {
        const headRes = await fetch(`/version.json?_t=${Date.now()}`, {
          method: 'HEAD',
          cache: 'no-store',
          signal: controller.signal,
        });
        const t1 = performance.now();
        const rtt = Math.max(0, t1 - t0);
        const dateHeader = headRes.headers.get('date');
        if (dateHeader) {
          const parsed = Date.parse(dateHeader);
          if (Number.isFinite(parsed) && parsed > 1_000_000_000_000) {
            setServerTimeOffset(parsed + 500, rtt);
            return true;
          }
        }
      } catch {
        // ignore static fallback error
      } finally {
        clearTimeout(timer);
      }
      return false;
    } finally {
      inflightClockCalibration = null;
    }
  })();

  return inflightClockCalibration;
}

export function getServerNow(): number {
  return Date.now() + serverTimeOffsetMs;
}

// Continuous non-resetting clock based on synchronized server time
export function getSecondsRemainingForMode(
  mode: GameTimeOption,
  timestamp: number = getServerNow()
): number {
  const sec = Math.floor(timestamp / 1000);
  const rem = mode - (sec % mode);
  return rem === 0 ? mode : rem;
}

// Synchronized period ID based on PKT (UTC+5) date and mode interval so server & all devices match
export function getPeriodForMode(
  mode: GameTimeOption,
  timestamp: number = getServerNow()
): string {
  const pktOffsetMs = 5 * 60 * 60 * 1000;
  const pktDate = new Date(timestamp + pktOffsetMs);
  const yyyy = pktDate.getUTCFullYear();
  const mm = String(pktDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(pktDate.getUTCDate()).padStart(2, '0');
  const midnightUtc = Date.UTC(yyyy, pktDate.getUTCMonth(), pktDate.getUTCDate());
  const secondsSinceMidnight = Math.max(0, Math.floor((timestamp + pktOffsetMs - midnightUtc) / 1000));
  const periodIndex = Math.floor(secondsSinceMidnight / mode) + 1;
  return `${yyyy}${mm}${dd}${String(periodIndex).padStart(5, '0')}`;
}

// Generate recent past periods deterministically before live server state loads
export function deterministicNumberForSeed(seedStr: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 10;
}

export function generateHistoryForMode(
  mode: GameTimeOption,
  count: number = 30,
  now: number = getServerNow()
): DrawResult[] {
  const history: DrawResult[] = [];
  for (let idx = 1; idx <= count; idx++) {
    const pastTime = now - idx * (mode * 1000);
    const period = getPeriodForMode(mode, pastTime);
    const number = deterministicNumberForSeed(`${mode}:${period}`);
    history.push({
      period,
      number,
      bigSmall: getBigSmallForNumber(number),
      colors: getColorsForNumber(number),
      timestamp: pastTime,
    });
  }
  return history;
}

// Load and catch up continuous history from localStorage for all 4 modes
export function getInitialHistoryByMode(): Record<GameTimeOption, DrawResult[]> {
  const modes: GameTimeOption[] = [30, 60, 180, 300];
  const now = getServerNow();
  let savedData: Partial<Record<GameTimeOption, DrawResult[]>> = {};

  try {
    const raw = localStorage.getItem('aloye_wingo_history_by_mode');
    if (raw) {
      savedData = JSON.parse(raw);
    }
  } catch {
    savedData = {};
  }

  const result: Record<GameTimeOption, DrawResult[]> = {
    30: [],
    60: [],
    180: [],
    300: []
  };

  for (const mode of modes) {
    const existing = savedData[mode];
    if (existing && Array.isArray(existing) && existing.length > 0) {
      // Catch up any periods that completed while the game was closed / refreshed
      const latestResult = existing[0];
      const latestTime = latestResult.timestamp || now;
      const missedIntervals = Math.floor((now - latestTime) / (mode * 1000));

      const newMissedResults: DrawResult[] = [];
      // Catch up up to 50 missed periods while offline
      const catchupCount = Math.min(missedIntervals, 50);
      for (let i = catchupCount; i >= 1; i--) {
        const missedTime = now - i * (mode * 1000);
        const period = getPeriodForMode(mode, missedTime);
        // Avoid adding duplicate period if it already exists in history
        if (!existing.some((r) => r.period === period) && !newMissedResults.some((r) => r.period === period)) {
          const number = deterministicNumberForSeed(`${mode}:${period}`);
          newMissedResults.unshift({
            period,
            number,
            bigSmall: getBigSmallForNumber(number),
            colors: getColorsForNumber(number),
            timestamp: missedTime,
          });
        }
      }

      // Combine missed results with existing, keeping max 80 items
      const combined = [...newMissedResults, ...existing].slice(0, 80);
      result[mode] = combined;
    } else {
      // First time initialization: generate real recent history based on today's time
      result[mode] = generateHistoryForMode(mode, 30, now);
    }
  }

  // Persist updated continuous history back to localStorage
  try {
    localStorage.setItem('aloye_wingo_history_by_mode', JSON.stringify(result));
  } catch {
    // ignore
  }

  return result;
}

// Legacy helper for backward compatibility
export function generateInitialHistory(): DrawResult[] {
  const all = getInitialHistoryByMode();
  return all[60];
}

/**
 * Deposit Bonus Tiers:
 * - Rs 100 – Rs 299: Rs 10 Bonus
 * - Rs 300 – Rs 499: Rs 20 Bonus
 * - Rs 500+: 20% Bonus
 */
export function calculateDepositBonus(amount: number): number {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 100) return 0;
  if (num >= 500) return Math.round(num * 0.2);
  if (num >= 300) return 20;
  return 10;
}
