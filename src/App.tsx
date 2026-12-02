import React, { useState, useEffect, useRef } from 'react';
import { Header } from './components/Header';
import { TicketCard } from './components/TicketCard';
import { BettingBoard } from './components/BettingBoard';
import { BetModal } from './components/BetModal';
import { CountdownOverlay } from './components/CountdownOverlay';
import { HistorySection } from './components/HistorySection';
import { DepositModal } from './components/DepositModal';
import { WithdrawModal } from './components/WithdrawModal';
import { WinModal } from './components/WinModal';
import { RulesModal } from './components/RulesModal';
import { InviteModal } from './components/InviteModal';
import { SplashScreen } from './components/SplashScreen';
import { AdminPanel } from './components/AdminPanel';
import { WordPressAdminBar } from './components/WordPressAdminBar';
import { AuthScreen } from './components/AuthScreen';
import { VipModal } from './components/VipModal';
import { VipBadge } from './components/VipBadge';
import { ProfileModal } from './components/ProfileModal';
import { apiFetch, registerApiReconnectHandler } from './components/ApiErrorBoundary';
import {
  DrawResult,
  UserBet,
  PaymentTransaction,
  BetCategory,
  GameTimeOption,
  AppTheme,
  RegisteredUser,
  AdminSummary,
  ForcedOutcomeSpec,
  AdminNotificationRecord,
  EmailConfigStatus,
  WinRatioStats
} from './types/game';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  getInitialHistoryByMode,
  getBigSmallForNumber,
  getColorsForNumber,
  calculateBetWin,
  getSecondsRemainingForMode,
  getPeriodForMode,
  setServerTimeOffset,
  getServerNow,
  calibrateServerClock,
  getClockSyncState,
  deterministicNumberForSeed
} from './utils/gameRules';
import { soundManager } from './utils/audio';
import {
  getVipProgress,
  resolveEquippedBadgeLevel,
  resolveUserVipXp,
} from './utils/vip';
import { auth } from './firebase';
import {
  adminApproveTransactionFirestore,
  adminDeleteDrawFirestore,
  adminDeleteTransactionFirestore,
  adminDeleteUserFirestore,
  adminEditTransactionFirestore,
  adminPublishDrawFirestore,
  adminRejectTransactionFirestore,
  adminSetGameModeFirestore,
  adminUpdateUserBalanceFirestore,
  createFirestoreBet,
  createFirestoreDeposit,
  createFirestoreWithdraw,
  isFirebaseAdminSession,
  isFirebaseVerifiedUser,
  settleFirestoreBets,
  subscribeAdminFirestore,
  subscribeDrawsFirestore,
  subscribePlayerFirestoreState,
  syncAdminSnapshotToFirestore,
} from './services/firestoreSync';
import {
  adminDeleteStaticUser,
  adminMutateStaticUserBalance,
  adminUnblockStaticPhone,
  adminUpdateStaticTransactionStatus,
  getApiUrl,
  getStaticAdminSnapshotData,
  getStaticUserById,
  isStaticMissingApiResponse,
  saveStaticTransaction,
  syncStaticUserState,
} from './utils/staticFallbackStore';

export default function App() {
  // 1. Theme, Language & Audio State
  const [theme, setTheme] = useState<AppTheme>(() => {
    try {
      const saved = localStorage.getItem('aloye_wingo_theme');
      return saved === 'green' ? 'green' : 'blue';
    } catch {
      return 'blue';
    }
  });
  const [language] = useState<'ur' | 'en'>('en');
  const [muted, setMuted] = useState<boolean>(false);
  const [musicEnabled, setMusicEnabled] = useState<boolean>(() => soundManager.getMusicEnabled());

  useEffect(() => {
    return soundManager.initBackgroundMusic();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('aloye_wingo_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      document.title = 'Muna WinGo';
      if (import.meta.env.DEV && 'serviceWorker' in navigator && navigator.serviceWorker?.getRegistrations) {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            for (const reg of regs) {
              const scriptUrl =
                reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
              if (scriptUrl.includes('dev-sw') || scriptUrl.includes('/sw.js')) {
                void reg.unregister().catch(() => {});
              }
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore
    }
  }, []);

  // 2. Authenticated User Session (Strict DB-Only Balance & State — NO localStorage balance/users)
  const [currentUser, setCurrentUser] = useState<RegisteredUser | null>(() => {
    try {
      const saved = localStorage.getItem('muna_current_user');
      return saved ? (JSON.parse(saved) as RegisteredUser) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      localStorage.removeItem('aloye_wingo_balance');
      localStorage.removeItem('muna_user_balances');
      localStorage.removeItem('muna_registered_users');
      localStorage.removeItem('muna_referral_earnings');
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      if (currentUser) {
        localStorage.setItem(
          'muna_current_user',
          JSON.stringify({
            id: currentUser.id,
            fullName: currentUser.fullName,
            phone: currentUser.phone,
            email: currentUser.email,
            authProvider: currentUser.authProvider,
            inviteCode: currentUser.inviteCode,
            vipXp: currentUser.vipXp,
            vipLevel: currentUser.vipLevel,
            equippedBadgeLevel: currentUser.equippedBadgeLevel,
            maxWithdrawLimit: currentUser.maxWithdrawLimit,
            createdAt: currentUser.createdAt,
          })
        );
      } else {
        localStorage.removeItem('muna_current_user');
      }
    } catch {
      // ignore
    }
  }, [currentUser]);

  const [balance, setBalance] = useState<number>(() => {
    try {
      const savedUser = localStorage.getItem('muna_current_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser) as RegisteredUser;
        const staticAcc = parsed?.id ? getStaticUserById(parsed.id) : null;
        if (staticAcc && typeof staticAcc.balance === 'number') {
          return staticAcc.balance;
        }
      }
    } catch {
      // ignore
    }
    return 0;
  });

  const [transactions, setTransactions] = useState<PaymentTransaction[]>(() => {
    try {
      const saved = localStorage.getItem('aloye_wingo_transactions');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [userBets, setUserBets] = useState<UserBet[]>(() => {
    try {
      const saved = localStorage.getItem('aloye_wingo_bets');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const balanceRef = useRef<number>(balance);
  const transactionsRef = useRef<PaymentTransaction[]>(transactions);
  const lastServerBalanceUpdatedAtRef = useRef<number>(0);
  const staticBalanceHydratedRef = useRef<boolean>(false);

  useEffect(() => {
    balanceRef.current = balance;
    if (currentUserRef.current?.id && staticBalanceHydratedRef.current) {
      syncStaticUserState(currentUserRef.current.id, {
        balance,
        vipXp: currentUserRef.current.vipXp,
        equippedBadgeLevel: currentUserRef.current.equippedBadgeLevel,
      });
    }
  }, [balance]);

  useEffect(() => {
    transactionsRef.current = transactions;
    try {
      localStorage.setItem('aloye_wingo_transactions', JSON.stringify(transactions));
    } catch {
      try {
        const lightweight = transactions.map(({ screenshotUrl: _s, ...rest }) => rest);
        localStorage.setItem('aloye_wingo_transactions', JSON.stringify(lightweight));
      } catch {
        // ignore storage quota errors
      }
    }
  }, [transactions]);

  useEffect(() => {
    try {
      localStorage.setItem('aloye_wingo_bets', JSON.stringify(userBets));
    } catch {
      // ignore storage quota errors
    }
  }, [userBets]);

  // Multi-tab session/history listener (never syncs balance from localStorage)
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'muna_current_user') {
        try {
          setCurrentUser(e.newValue ? (JSON.parse(e.newValue) as RegisteredUser) : null);
        } catch {
          setCurrentUser(null);
        }
      }
      if (e.key === 'muna_forced_numbers' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue) as Record<GameTimeOption, number | null>;
          forcedNumbersRef.current = parsed;
          setForcedNumbers(parsed);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // 3. Game Cycle State with Continuous Absolute Synchronized Clock
  const [gameTime, setGameTime] = useState<GameTimeOption>(60);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(() =>
    getSecondsRemainingForMode(60)
  );
  const [currentPeriod, setCurrentPeriod] = useState<string>(() =>
    getPeriodForMode(60)
  );
  const [historyByMode, setHistoryByMode] = useState<Record<GameTimeOption, DrawResult[]>>(() =>
    getInitialHistoryByMode()
  );

  // Active gameHistory dynamically derived from the selected gameTime mode
  const gameHistory = historyByMode[gameTime] || [];

  const historyByModeRef = useRef(historyByMode);
  const userBetsRef = useRef(userBets);

  // Persist continuous history across reloads & sessions
  useEffect(() => {
    historyByModeRef.current = historyByMode;
    try {
      localStorage.setItem('aloye_wingo_history_by_mode', JSON.stringify(historyByMode));
    } catch {
      // ignore
    }
  }, [historyByMode]);

  useEffect(() => {
    userBetsRef.current = userBets;
  }, [userBets]);

  // Synchronized refs to prevent stale closures and prevent interval restarts
  const gameTimeRef = useRef<GameTimeOption>(gameTime);
  const lastPlayedSecondRef = useRef<number>(-1);
  const lastRenderedSecondRef = useRef<number>(-1);
  const lastRenderedPeriodRef = useRef<string>('');
  const lastLocalForceAtRef = useRef<Record<GameTimeOption, number>>({
    30: 0,
    60: 0,
    180: 0,
    300: 0,
  });
  const resolvingPastSetRef = useRef<Set<string>>(new Set());
  const lastPeriodPerModeRef = useRef<Record<GameTimeOption, string>>({
    30: getPeriodForMode(30),
    60: getPeriodForMode(60),
    180: getPeriodForMode(180),
    300: getPeriodForMode(300),
  });
  const seenResyncEpochRef = useRef<number>(getClockSyncState().resyncEpoch);

  useEffect(() => {
    gameTimeRef.current = gameTime;
  }, [gameTime]);

  // 4. Betting Multiplier & Active Bet State
  const [selectedMultiplier, setSelectedMultiplier] = useState<number>(1);
  const [activeCategory, setActiveCategory] = useState<BetCategory | null>(null);
  const [activeSelection, setActiveSelection] = useState<string | number | null>(null);

  // 5. Modals State
  const [isLoadingSplash, setIsLoadingSplash] = useState<boolean>(true);
  const isLoadingSplashRef = useRef<boolean>(isLoadingSplash);
  useEffect(() => {
    isLoadingSplashRef.current = isLoadingSplash;
  }, [isLoadingSplash]);

  const isUserSignedInRef = useRef<boolean>(Boolean(currentUser));
  useEffect(() => {
    isUserSignedInRef.current = Boolean(currentUser);
  }, [currentUser]);

  const [adminPin, setAdminPin] = useState<string>(() => {
    try {
      return localStorage.getItem('muna_admin_master_pin') || '786';
    } catch {
      return '786';
    }
  });
  const [adminUsers, setAdminUsers] = useState<RegisteredUser[]>([]);
  const [blockedPhones, setBlockedPhones] = useState<string[]>([]);
  const [commitHashes, setCommitHashes] = useState<Partial<Record<GameTimeOption, string>>>({});
  const [adminTransactions, setAdminTransactions] = useState<PaymentTransaction[]>([]);
  const [adminBets, setAdminBets] = useState<UserBet[]>([]);
  const [adminSummary, setAdminSummary] = useState<AdminSummary | undefined>(undefined);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotificationRecord[]>([]);
  const [emailConfig, setEmailConfig] = useState<EmailConfigStatus | undefined>(undefined);
  const [winRatePercent, setWinRatePercent] = useState<number>(30);
  const [winStats, setWinStats] = useState<WinRatioStats | undefined>(undefined);
  const [lastAdminSyncedAt, setLastAdminSyncedAt] = useState<number>(0);
  const lastSeenNotifIdRef = useRef<string | null>(null);
  const [referralEarnings, setReferralEarnings] = useState<number>(0);
  const [invitedCount, setInvitedCount] = useState<number>(0);

  const currentUserRef = useRef<RegisteredUser | null>(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const adminPinRef = useRef<string>(adminPin);
  useEffect(() => {
    adminPinRef.current = adminPin;
  }, [adminPin]);

  const settledPeriodsRef = useRef<Set<string>>(new Set());
  const playerSyncSeqRef = useRef<number>(0);
  const betInFlightRef = useRef<number>(0);
  const lastSessionRehydrateAtRef = useRef<number>(0);
  const coldRestorePromiseRef = useRef<Promise<boolean> | null>(null);
  const fetchAdminPromiseRef = useRef<Promise<any> | null>(null);
  const lastAdminFetchAtRef = useRef<number>(0);
  const adminLocalSyncedRef = useRef<boolean>(false);
  const deletedUserIdsRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = localStorage.getItem('muna_deleted_user_ids');
        return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
      } catch {
        return new Set<string>();
      }
    })()
  );
  const deletedPhonesRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = localStorage.getItem('muna_deleted_phones');
        return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
      } catch {
        return new Set<string>();
      }
    })()
  );
  const serverAdminUsersRef = useRef<RegisteredUser[]>([]);
  const fsAdminUsersRef = useRef<RegisteredUser[]>([]);
  const serverAdminTxsRef = useRef<PaymentTransaction[]>([]);
  const fsAdminTxsRef = useRef<PaymentTransaction[]>([]);
  const serverAdminBetsRef = useRef<UserBet[]>([]);
  const fsAdminBetsRef = useRef<UserBet[]>([]);
  const serverPlayerTxsRef = useRef<PaymentTransaction[]>([]);
  const fsPlayerTxsRef = useRef<PaymentTransaction[]>([]);
  const [firebaseUid, setFirebaseUid] = useState<string | null>(() => auth.currentUser?.uid || null);

  const [isAdminOpen, setIsAdminOpen] = useState<boolean>(false);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const hasAdminParam =
        urlParams.get('admin') === 'true' ||
        urlParams.get('admin') === '1' ||
        window.location.hash.includes('admin');
      const savedAdmin = localStorage.getItem('muna_admin_logged_in') === 'true';
      return hasAdminParam || savedAdmin;
    } catch {
      return false;
    }
  });
  const isAdminAuthRef = useRef<boolean>(isAdminAuthenticated);
  useEffect(() => {
    isAdminAuthRef.current = isAdminAuthenticated;
  }, [isAdminAuthenticated]);

  const [isDepositOpen, setIsDepositOpen] = useState<boolean>(false);
  const [depositInitialTab, setDepositInitialTab] = useState<'form' | 'history'>('form');
  const [isWithdrawOpen, setIsWithdrawOpen] = useState<boolean>(false);
  const [withdrawInitialTab, setWithdrawInitialTab] = useState<'form' | 'history'>('form');
  const [isRulesOpen, setIsRulesOpen] = useState<boolean>(false);
  const [isInviteOpen, setIsInviteOpen] = useState<boolean>(false);
  const [isVipOpen, setIsVipOpen] = useState<boolean>(false);
  const [isProfileOpen, setIsProfileOpen] = useState<boolean>(false);
  const [sessionPassword, setSessionPassword] = useState<string>('');
  const [isBetModalOpen, setIsBetModalOpen] = useState<boolean>(false);
  const [isWinModalOpen, setIsWinModalOpen] = useState<boolean>(false);

  // Admin Forced Next Outcome State (server-authoritative with cross-container HMAC forceTokens + 3.5s local optimistic guard)
  const [forcedNumbers, setForcedNumbers] = useState<Record<GameTimeOption, number | null>>(() => {
    try {
      const saved = localStorage.getItem('muna_forced_numbers');
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Record<GameTimeOption, number | null>>;
        return {
          30: typeof parsed[30] === 'number' ? parsed[30]! : null,
          60: typeof parsed[60] === 'number' ? parsed[60]! : null,
          180: typeof parsed[180] === 'number' ? parsed[180]! : null,
          300: typeof parsed[300] === 'number' ? parsed[300]! : null,
        };
      }
    } catch {
      // ignore
    }
    return { 30: null, 60: null, 180: null, 300: null };
  });
  const forcedNumbersRef = useRef(forcedNumbers);

  const [forcedOutcomes, setForcedOutcomes] = useState<
    Record<GameTimeOption, ForcedOutcomeSpec | null>
  >(() => {
    try {
      const saved = localStorage.getItem('muna_forced_outcomes');
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Record<GameTimeOption, ForcedOutcomeSpec | null>>;
        const serverNow = getServerNow();
        const sanitizeSpec = (m: GameTimeOption, s: ForcedOutcomeSpec | null | undefined) => {
          if (!s) return null;
          if (!s.persistent && s.targetPeriod && s.targetPeriod < getPeriodForMode(m, serverNow - 4500)) {
            return null;
          }
          return s;
        };
        return {
          30: sanitizeSpec(30, parsed[30]),
          60: sanitizeSpec(60, parsed[60]),
          180: sanitizeSpec(180, parsed[180]),
          300: sanitizeSpec(300, parsed[300]),
        };
      }
    } catch {
      // ignore
    }
    return { 30: null, 60: null, 180: null, 300: null };
  });
  const forcedOutcomesRef = useRef(forcedOutcomes);

  const forceTokensRef = useRef<Record<GameTimeOption, string | null>>((() => {
    try {
      const saved = localStorage.getItem('muna_admin_force_tokens');
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Record<GameTimeOption, string | null>>;
        return {
          30: typeof parsed[30] === 'string' ? parsed[30]! : null,
          60: typeof parsed[60] === 'string' ? parsed[60]! : null,
          180: typeof parsed[180] === 'string' ? parsed[180]! : null,
          300: typeof parsed[300] === 'string' ? parsed[300]! : null,
        };
      }
    } catch {
      // ignore
    }
    return { 30: null, 60: null, 180: null, 300: null };
  })());

  const persistForceTokensAndMaps = (
    outcomes: Record<GameTimeOption, ForcedOutcomeSpec | null>,
    numbers: Record<GameTimeOption, number | null>,
    tokens: Record<GameTimeOption, string | null>
  ) => {
    try {
      localStorage.setItem('muna_admin_force_tokens', JSON.stringify(tokens));
      localStorage.setItem('muna_forced_outcomes', JSON.stringify(outcomes));
      localStorage.setItem('muna_forced_numbers', JSON.stringify(numbers));
    } catch {
      // ignore
    }
  };

  const mergeHistoryLists = (
    mode: GameTimeOption,
    localList: DrawResult[] = [],
    incomingList: DrawResult[] = [],
    preferIncoming = true
  ): DrawResult[] => {
    const activePeriod = getPeriodForMode(mode, getServerNow());
    const map = new Map<string, DrawResult>();
    const addList = (list: DrawResult[], isIncoming: boolean) => {
      for (const item of list) {
        if (!item?.period) continue;
        if (item.period >= activePeriod) continue;
        const prev = map.get(item.period);
        if (!prev) {
          map.set(item.period, item);
        } else if (item.isManualOverride && !prev.isManualOverride) {
          map.set(item.period, item);
        } else if (prev.isManualOverride && !item.isManualOverride) {
          // keep manual override
        } else if (item.commitHash && !prev.commitHash) {
          map.set(item.period, item);
        } else if (!prev.commitHash && isIncoming && preferIncoming) {
          map.set(item.period, item);
        } else if (isIncoming && preferIncoming && Boolean(item.commitHash) === Boolean(prev.commitHash)) {
          map.set(item.period, item);
        }
      }
    };
    addList(localList, false);
    addList(incomingList, true);
    return Array.from(map.values())
      .sort((a, b) => b.period.localeCompare(a.period))
      .slice(0, 80);
  };

  const mergeHistoryByMode = (
    localMap: Record<GameTimeOption, DrawResult[]>,
    incomingMap?: Partial<Record<GameTimeOption, DrawResult[]>> | null,
    preferIncoming = true
  ): Record<GameTimeOption, DrawResult[]> => {
    const modesList: GameTimeOption[] = [30, 60, 180, 300];
    const next = { ...localMap };
    for (const m of modesList) {
      next[m] = mergeHistoryLists(m, localMap?.[m] || [], incomingMap?.[m] || [], preferIncoming);
    }
    return next;
  };

  const mergeUserBets = (localBets: UserBet[] = [], serverBets: UserBet[] = []): UserBet[] => {
    const now = Date.now();
    const map = new Map<string, UserBet>();

    for (const sb of serverBets) {
      if (!sb?.id) continue;
      map.set(sb.id, sb);
    }

    for (const lb of localBets) {
      if (!lb?.id) continue;
      const existing = map.get(lb.id);
      if (existing) {
        // Keep whichever is settled ('won'/'lost'), and preserve HMAC betToken
        if (existing.status === 'pending' && lb.status !== 'pending') {
          map.set(lb.id, { ...lb, betToken: lb.betToken || existing.betToken });
        } else {
          map.set(lb.id, { ...existing, betToken: existing.betToken || lb.betToken });
        }
        continue;
      }

      // Deduplicate optimistic local tempBet if serverBet already replaced it on another device/call
      if (!lb.betToken) {
        const hasEquivalentServerBet = serverBets.some(
          (sb) =>
            (sb.mode || 60) === (lb.mode || 60) &&
            sb.period === lb.period &&
            sb.category === lb.category &&
            String(sb.selection) === String(lb.selection) &&
            Number(sb.totalAmount) === Number(lb.totalAmount) &&
            Math.abs((sb.timestamp || 0) - (lb.timestamp || 0)) < 10000
        );
        if (hasEquivalentServerBet) continue;
      }

      // Preserve bets with valid HMAC betToken OR recent local bets (< 15 min) so another cold container NEVER erases them!
      const isRecent = now - (lb.timestamp || 0) < 15 * 60 * 1000;
      if (lb.betToken || isRecent || lb.status !== 'pending') {
        map.set(lb.id, lb);
      }
    }

    return Array.from(map.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 120);
  };

  const applyServerForcedMaps = (
    outcomes?: Record<GameTimeOption, ForcedOutcomeSpec | null>,
    numbers?: Record<GameTimeOption, number | null>,
    isLocalForce = false,
    incomingTokens?: Record<GameTimeOption, string | null>
  ) => {
    const now = Date.now();
    const serverNow = getServerNow();
    const modesList: GameTimeOption[] = [30, 60, 180, 300];
    const nextTokens = { ...forceTokensRef.current };
    const mergedOutcomes = { ...forcedOutcomesRef.current };
    const mergedNums = { ...forcedNumbersRef.current };

    for (const m of modesList) {
      const curSpec = forcedOutcomesRef.current[m];
      const curPeriodNow = getPeriodForMode(m, serverNow);
      const curTargetResolved = Boolean(
        curSpec?.targetPeriod &&
          (historyByModeRef.current[m] || []).some((r) => r.period === curSpec.targetPeriod)
      );
      const hasUnresolvedLocalForce = Boolean(
        forceTokensRef.current[m] &&
          curSpec &&
          (curSpec.persistent || (!curTargetResolved && (!curSpec.targetPeriod || curSpec.targetPeriod >= curPeriodNow)))
      );
      const withinGuardWindow = now - lastLocalForceAtRef.current[m] <= 3500;
      const incomingOutcome = outcomes ? outcomes[m] ?? null : undefined;
      const shouldProtectFromColdNull = Boolean(
        !isLocalForce &&
          incomingOutcome === null &&
          hasUnresolvedLocalForce
      );

      if (isLocalForce || (!withinGuardWindow && !shouldProtectFromColdNull)) {
        if (incomingTokens && incomingTokens[m] !== undefined) {
          nextTokens[m] = incomingTokens[m] ?? null;
        }
        if (outcomes) {
          mergedOutcomes[m] = outcomes[m] ?? null;
          if (!outcomes[m]) {
            nextTokens[m] = null;
          }
        }
        if (numbers) {
          mergedNums[m] = numbers[m] ?? null;
        }
      }
    }

    forceTokensRef.current = nextTokens;
    forcedOutcomesRef.current = mergedOutcomes;
    forcedNumbersRef.current = mergedNums;
    setForcedOutcomes(mergedOutcomes);
    setForcedNumbers(mergedNums);
    persistForceTokensAndMaps(mergedOutcomes, mergedNums, nextTokens);
  };

  const normalizePhoneKey = (raw?: string) => String(raw || '').replace(/\s|-/g, '').trim();

  const persistDeletedTombstones = () => {
    try {
      localStorage.setItem(
        'muna_deleted_user_ids',
        JSON.stringify(Array.from(deletedUserIdsRef.current))
      );
      localStorage.setItem(
        'muna_deleted_phones',
        JSON.stringify(Array.from(deletedPhonesRef.current))
      );
    } catch {
      // ignore
    }
  };

  const isUserDeletedLocally = (u: { id?: string; phone?: string }) => {
    if (u.id && deletedUserIdsRef.current.has(u.id)) return true;
    const cp = normalizePhoneKey(u.phone);
    if (cp && deletedPhonesRef.current.has(cp)) return true;
    return false;
  };

  const purgeActiveSession = (idsToRemove: Set<string>, phonesToRemove?: Set<string>) => {
    try {
      localStorage.removeItem('muna_registered_users');
      localStorage.removeItem('muna_user_balances');
      localStorage.removeItem('aloye_wingo_balance');
      localStorage.removeItem('muna_referral_earnings');
    } catch {
      // ignore
    }

    const active = currentUserRef.current;
    if (
      active &&
      (idsToRemove.has(active.id) ||
        (phonesToRemove && phonesToRemove.has(normalizePhoneKey(active.phone))))
    ) {
      try {
        localStorage.removeItem('muna_session_token');
        localStorage.removeItem('muna_balance_token');
      } catch {
        // ignore
      }
      currentUserRef.current = null;
      isUserSignedInRef.current = false;
      balanceRef.current = 0;
      setBalance(0);
      setTransactions([]);
      setUserBets([]);
      setCurrentUser(null);
      void signOut(auth).catch(() => {});
    }
  };

  const mergeByIdPreferNonPending = (
    primary: PaymentTransaction[],
    secondary: PaymentTransaction[]
  ): PaymentTransaction[] => {
    const map = new Map<string, PaymentTransaction>();
    for (const tx of [...primary, ...secondary]) {
      if (!tx?.id) continue;
      const prev = map.get(tx.id);
      if (!prev) {
        map.set(tx.id, tx);
      } else if (prev.status === 'pending' && tx.status !== 'pending') {
        map.set(tx.id, tx);
      } else if ((tx.timestamp || 0) > (prev.timestamp || 0)) {
        map.set(tx.id, tx);
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  };

  const recomputeMergedAdminUsers = (): RegisteredUser[] => {
    const merged = new Map<string, RegisteredUser>();
    for (const u of [...fsAdminUsersRef.current, ...serverAdminUsersRef.current]) {
      if (!isUserDeletedLocally(u)) {
        const prev = merged.get(u.id);
        if (!prev) {
          merged.set(u.id, u);
        } else {
          merged.set(u.id, {
            ...prev,
            ...u,
            email: u.email || prev.email,
            balance:
              (u.balanceUpdatedAt || 0) >= (prev.balanceUpdatedAt || 0)
                ? u.balance
                : prev.balance,
          });
        }
      }
    }
    const sorted = Array.from(merged.values()).sort(
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    );
    setAdminUsers(sorted);
    return sorted;
  };

  const recomputeMergedAdminTransactions = (): PaymentTransaction[] => {
    const merged = mergeByIdPreferNonPending(serverAdminTxsRef.current, fsAdminTxsRef.current);
    setAdminTransactions(merged);
    return merged;
  };

  const recomputeMergedAdminBets = (): UserBet[] => {
    const map = new Map<string, UserBet>();
    for (const b of [...fsAdminBetsRef.current, ...serverAdminBetsRef.current]) {
      if (!b?.id) continue;
      const prev = map.get(b.id);
      if (!prev || (prev.status === 'pending' && b.status !== 'pending')) {
        map.set(b.id, b);
      }
    }
    const merged = Array.from(map.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 250);
    setAdminBets(merged);
    return merged;
  };

  const applyAdminSnapshot = (data: {
    serverTime?: number;
    users?: RegisteredUser[];
    deletedUserIds?: string[];
    deletedPhones?: string[];
    blockedPhones?: string[];
    transactions?: PaymentTransaction[];
    bets?: UserBet[];
    summary?: AdminSummary;
    adminNotifications?: AdminNotificationRecord[];
    emailConfig?: EmailConfigStatus;
    winRatePercent?: number;
    winStats?: WinRatioStats;
    forcedNumbers?: Record<GameTimeOption, number | null>;
    forcedOutcomes?: Record<GameTimeOption, ForcedOutcomeSpec | null>;
    forceTokens?: Record<GameTimeOption, string | null>;
    historyByMode?: Record<GameTimeOption, DrawResult[]>;
    commitHashes?: Partial<Record<GameTimeOption, string>>;
  }, rttMs?: number) => {
    if (typeof data.serverTime === 'number') setServerTimeOffset(data.serverTime, rttMs);
    if (data.commitHashes) setCommitHashes((prev) => ({ ...prev, ...data.commitHashes }));
    let tombstonesChanged = false;
    if (Array.isArray(data.deletedUserIds)) {
      for (const id of data.deletedUserIds) {
        if (id && !deletedUserIdsRef.current.has(id)) {
          deletedUserIdsRef.current.add(id);
          tombstonesChanged = true;
        }
      }
    }
    if (Array.isArray(data.deletedPhones)) {
      for (const ph of data.deletedPhones) {
        const cp = normalizePhoneKey(ph);
        if (cp && !deletedPhonesRef.current.has(cp)) {
          deletedPhonesRef.current.add(cp);
          tombstonesChanged = true;
        }
      }
    }
    if (Array.isArray(data.blockedPhones)) {
      setBlockedPhones(data.blockedPhones);
      for (const ph of data.blockedPhones) {
        const cp = normalizePhoneKey(ph);
        if (cp && !deletedPhonesRef.current.has(cp)) {
          deletedPhonesRef.current.add(cp);
          tombstonesChanged = true;
        }
      }
    }
    if (tombstonesChanged) {
      persistDeletedTombstones();
      purgeActiveSession(deletedUserIdsRef.current, deletedPhonesRef.current);
    }
    let mergedUsersList: RegisteredUser[] | null = null;
    let mergedTxsList: PaymentTransaction[] | null = null;
    let mergedBetsList: UserBet[] | null = null;
    if (Array.isArray(data.users)) {
      serverAdminUsersRef.current = data.users.filter((u) => !isUserDeletedLocally(u));
      mergedUsersList = recomputeMergedAdminUsers();
    }
    if (Array.isArray(data.transactions)) {
      serverAdminTxsRef.current = data.transactions;
      mergedTxsList = recomputeMergedAdminTransactions();
    }
    if (Array.isArray(data.bets)) {
      serverAdminBetsRef.current = data.bets;
      mergedBetsList = recomputeMergedAdminBets();
    }
    if (data.summary) setAdminSummary(data.summary);
    if (Array.isArray(data.adminNotifications)) {
      const latest = data.adminNotifications[0];
      if (
        latest?.id &&
        lastSeenNotifIdRef.current &&
        lastSeenNotifIdRef.current !== latest.id &&
        (latest.eventType === 'signup' || latest.eventType === 'deposit' || latest.eventType === 'withdraw')
      ) {
        soundManager.playWin();
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(latest.title, {
              body: latest.summary,
              icon: '/muna-logo-512.png',
            });
          } catch {
            // ignore unsupported notification constructor on certain mobile webviews
          }
        }
      }
      if (latest?.id) {
        lastSeenNotifIdRef.current = latest.id;
      }
      setAdminNotifications(data.adminNotifications);
    }
    if (data.emailConfig) setEmailConfig(data.emailConfig);
    if (typeof data.winRatePercent === 'number') setWinRatePercent(data.winRatePercent);
    if (data.winStats) setWinStats(data.winStats);
    applyServerForcedMaps(data.forcedOutcomes, data.forcedNumbers, false, data.forceTokens);
    if (data.historyByMode) {
      const mergedHist = mergeHistoryByMode(historyByModeRef.current, data.historyByMode, true);
      historyByModeRef.current = mergedHist;
      setHistoryByMode(mergedHist);
    }
    if (isFirebaseAdminSession()) {
      void syncAdminSnapshotToFirestore({
        users: mergedUsersList || serverAdminUsersRef.current,
        transactions: mergedTxsList || serverAdminTxsRef.current,
        bets: mergedBetsList || serverAdminBetsRef.current,
        historyByMode: historyByModeRef.current,
      }).catch(() => {});
    }
    lastAdminFetchAtRef.current = Date.now();
    setLastAdminSyncedAt(Date.now());
  };

  const syncLocalRecordsToAdminServer = async (pinToUse: string) => {
    try {
      const rawTxs = localStorage.getItem('aloye_wingo_transactions');
      const localTxs = rawTxs ? JSON.parse(rawTxs) : [];
      if (Array.isArray(localTxs) && localTxs.length > 0) {
        const res = await apiFetch(getApiUrl('/api/admin/sync-local'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pin: pinToUse,
            transactions: localTxs,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          applyAdminSnapshot(data);
          return true;
        }
      }
    } catch {
      // ignore
    }
    return false;
  };

  const fetchAdminState = async (pinOverride?: string, force = false) => {
    if (fetchAdminPromiseRef.current && !force) {
      return fetchAdminPromiseRef.current;
    }
    const promise = (async () => {
      let pinToUse = pinOverride || adminPinRef.current || '786';
      try {
        if (!adminLocalSyncedRef.current) {
          adminLocalSyncedRef.current = true;
          void syncLocalRecordsToAdminServer(pinToUse);
        }

        const forceTokensHeader = JSON.stringify(forceTokensRef.current);
        const t0 = performance.now();
        let res = await apiFetch(getApiUrl(`/api/admin/state?_t=${Date.now()}`), {
          headers: {
            'x-admin-pin': pinToUse,
            'x-force-tokens': forceTokensHeader,
          },
          cache: 'no-store',
        });
        let rttMs = Math.max(0, performance.now() - t0);

        // If cached custom PIN became stale after server restart, retry default master PIN '786'
        if (res.status === 401 && pinToUse !== '786') {
          const tRetry0 = performance.now();
          res = await apiFetch(getApiUrl(`/api/admin/state?_t=${Date.now()}`), {
            headers: {
              'x-admin-pin': '786',
              'x-force-tokens': forceTokensHeader,
            },
            cache: 'no-store',
          });
          rttMs = Math.max(0, performance.now() - tRetry0);
          if (res.ok) {
            pinToUse = '786';
            adminPinRef.current = '786';
            setAdminPin('786');
            try {
              localStorage.setItem('muna_admin_master_pin', '786');
            } catch {
              // ignore
            }
          }
        }

        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;

        if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
          applyAdminSnapshot(data, rttMs);
          return data;
        } else if (isStaticMissingApiResponse(res, data)) {
          const staticSnap = getStaticAdminSnapshotData();
          serverAdminUsersRef.current = staticSnap.users.filter((u) => !isUserDeletedLocally(u));
          serverAdminTxsRef.current = staticSnap.transactions;
          setBlockedPhones(staticSnap.blockedPhones);
          recomputeMergedAdminUsers();
          recomputeMergedAdminTransactions();
          lastAdminFetchAtRef.current = Date.now();
          setLastAdminSyncedAt(Date.now());
          return staticSnap;
        } else if (res.status === 401) {
          isAdminAuthRef.current = false;
          setIsAdminAuthenticated(false);
          try {
            localStorage.removeItem('muna_admin_logged_in');
          } catch {
            // ignore
          }
        }
      } catch {
        const staticSnap = getStaticAdminSnapshotData();
        if (staticSnap.users.length > 0 || staticSnap.transactions.length > 0) {
          serverAdminUsersRef.current = staticSnap.users.filter((u) => !isUserDeletedLocally(u));
          serverAdminTxsRef.current = staticSnap.transactions;
          setBlockedPhones(staticSnap.blockedPhones);
          recomputeMergedAdminUsers();
          recomputeMergedAdminTransactions();
          lastAdminFetchAtRef.current = Date.now();
          setLastAdminSyncedAt(Date.now());
        }
      } finally {
        fetchAdminPromiseRef.current = null;
      }
      return null;
    })();
    fetchAdminPromiseRef.current = promise;
    return promise;
  };

  const syncUserSessionWithServer = (
    userObj: RegisteredUser,
    restoreIfColdStart = true
  ): Promise<boolean> => {
    if (coldRestorePromiseRef.current) {
      return coldRestorePromiseRef.current;
    }

    const promise = (async () => {
      try {
        const savedToken = localStorage.getItem('muna_session_token') || '';
        const savedBalanceToken = localStorage.getItem('muna_balance_token') || '';
        const t0 = performance.now();
        const res = await apiFetch(getApiUrl('/api/auth/sync-session'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user: userObj,
            sessionToken: savedToken,
            balanceToken: savedBalanceToken,
            restoreIfColdStart,
            localBalance: balanceRef.current,
            localTransactions: transactionsRef.current,
            localBets: userBetsRef.current,
          }),
        });
        const rttMs = Math.max(0, performance.now() - t0);

        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const body = ct.includes('application/json') ? await res.json().catch(() => null) : null;

        if (isStaticMissingApiResponse(res, body)) {
          const staticAcc = getStaticUserById(userObj.id);
          if (staticAcc) {
            if (typeof staticAcc.balance === 'number' && betInFlightRef.current === 0) {
              balanceRef.current = staticAcc.balance;
              setBalance(staticAcc.balance);
            }
            if (typeof staticAcc.referralEarnings === 'number') {
              setReferralEarnings(staticAcc.referralEarnings);
            }
            if (typeof staticAcc.invitedCount === 'number') {
              setInvitedCount(staticAcc.invitedCount);
            }
          }
          staticBalanceHydratedRef.current = true;
          return Boolean(staticAcc);
        }

        if (
          (res.status === 410 || res.status === 403) &&
          (body?.explicitlyDeleted || body?.blocked)
        ) {
          deletedUserIdsRef.current.add(userObj.id);
          const cp = normalizePhoneKey(userObj.phone);
          if (cp) deletedPhonesRef.current.add(cp);
          persistDeletedTombstones();
          purgeActiveSession(new Set([userObj.id]), cp ? new Set([cp]) : undefined);
          return false;
        }

        if (!res.ok || !body) {
          return false;
        }

        if (body.sessionToken) {
          try {
            localStorage.setItem('muna_session_token', String(body.sessionToken));
          } catch {
            // ignore
          }
        }
        if (body.balanceToken) {
          try {
            localStorage.setItem('muna_balance_token', String(body.balanceToken));
          } catch {
            // ignore
          }
        }
        if (body.user) {
          deletedUserIdsRef.current.delete(body.user.id);
          const cp = normalizePhoneKey(body.user.phone);
          if (cp) deletedPhonesRef.current.delete(cp);
          persistDeletedTombstones();
          currentUserRef.current = body.user;
          setCurrentUser(body.user);
        }
        if (typeof body.serverTime === 'number') setServerTimeOffset(body.serverTime, rttMs);
        if (body.commitHashes) setCommitHashes((prev) => ({ ...prev, ...body.commitHashes }));
        if (typeof body.balance === 'number' && betInFlightRef.current === 0) {
          lastServerBalanceUpdatedAtRef.current =
            typeof body.balanceUpdatedAt === 'number' ? body.balanceUpdatedAt : Date.now();
          balanceRef.current = body.balance;
          setBalance(body.balance);
        }
        if (Array.isArray(body.transactions)) {
          serverPlayerTxsRef.current = body.transactions;
          setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
        }
        if (Array.isArray(body.bets)) {
          const mergedBets = mergeUserBets(userBetsRef.current, body.bets as UserBet[]);
          userBetsRef.current = mergedBets;
          setUserBets(mergedBets);
        }
        if (body.historyByMode) {
          const mergedHist = mergeHistoryByMode(historyByModeRef.current, body.historyByMode, true);
          historyByModeRef.current = mergedHist;
          setHistoryByMode(mergedHist);
        }
        if (typeof body.referralEarnings === 'number') {
          setReferralEarnings(body.referralEarnings);
        }
        if (typeof body.invitedCount === 'number') {
          setInvitedCount(body.invitedCount);
        }
        return true;
      } catch {
        return false;
      } finally {
        coldRestorePromiseRef.current = null;
      }
    })();

    coldRestorePromiseRef.current = promise;
    return promise;
  };

  const syncPlayerState = async (userId?: string) => {
    const uid = userId ?? currentUserRef.current?.id;
    const reqSeq = playerSyncSeqRef.current;
    try {
      const url = getApiUrl(`/api/player/state?${uid ? `userId=${encodeURIComponent(uid)}&` : ''}${currentUserRef.current?.phone ? `phone=${encodeURIComponent(currentUserRef.current.phone)}&` : ''}_t=${Date.now()}`);
      const t0 = performance.now();
      const res = await apiFetch(url, { cache: 'no-store' });
      const rttMs = Math.max(0, performance.now() - t0);
      if (!res.ok) return;
      const data = await res.json();
      if (typeof data.serverTime === 'number') {
        setServerTimeOffset(data.serverTime, rttMs);
      }
      if (data.commitHashes) {
        setCommitHashes((prev) => ({ ...prev, ...data.commitHashes }));
      }
      if (data.historyByMode) {
        const mergedHist = mergeHistoryByMode(historyByModeRef.current, data.historyByMode, true);
        historyByModeRef.current = mergedHist;
        setHistoryByMode(mergedHist);
      }

      // Only log out if explicitly deleted or blocked by Admin!
      if (uid && (data.explicitlyDeleted || data.blocked || data.deleted)) {
        deletedUserIdsRef.current.add(uid);
        const cp = normalizePhoneKey(currentUserRef.current?.phone);
        if (cp) deletedPhonesRef.current.add(cp);
        persistDeletedTombstones();
        purgeActiveSession(new Set([uid]), cp ? new Set([cp]) : undefined);
        return;
      }

      // Cold serverless container spun up without user in ephemeral memory -> restore silently!
      if (uid && data.notInDb && currentUserRef.current && currentUserRef.current.id === uid) {
        void syncUserSessionWithServer(currentUserRef.current, true);
        return;
      }

      // Never overwrite optimistic bet deduction or fresh mutation with stale GET response
      if (betInFlightRef.current > 0 || reqSeq !== playerSyncSeqRef.current) {
        return;
      }

      if (uid && data.user) {
        setCurrentUser((prev) =>
          prev && prev.id === data.user.id
            ? {
                ...prev,
                fullName:
                  typeof data.user.fullName === 'string' && data.user.fullName.trim()
                    ? data.user.fullName
                    : prev.fullName,
                inviteCode:
                  typeof data.user.inviteCode === 'string' && data.user.inviteCode.trim()
                    ? data.user.inviteCode
                    : prev.inviteCode,
                vipXp:
                  typeof data.user.vipXp === 'number'
                    ? Math.max(prev.vipXp || 0, data.user.vipXp)
                    : prev.vipXp,
                vipLevel:
                  typeof data.user.vipLevel === 'number' ? data.user.vipLevel : prev.vipLevel,
                equippedBadgeLevel:
                  typeof data.user.equippedBadgeLevel === 'number'
                    ? data.user.equippedBadgeLevel
                    : prev.equippedBadgeLevel,
                maxWithdrawLimit:
                  typeof data.user.maxWithdrawLimit === 'number'
                    ? data.user.maxWithdrawLimit
                    : prev.maxWithdrawLimit,
              }
            : prev
        );
        if (data.balanceToken) {
          try {
            localStorage.setItem('muna_balance_token', String(data.balanceToken));
          } catch {
            // ignore
          }
        }
        if (typeof data.balance === 'number') {
          lastServerBalanceUpdatedAtRef.current =
            typeof data.balanceUpdatedAt === 'number' ? data.balanceUpdatedAt : Date.now();
          balanceRef.current = data.balance;
          setBalance(data.balance);
        }
        if (Array.isArray(data.transactions)) {
          serverPlayerTxsRef.current = data.transactions;
          setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
        }
        if (Array.isArray(data.bets)) {
          const prevPending = userBetsRef.current.filter((b) => b.status === 'pending');
          const rawServerBets = data.bets as UserBet[];
          const latestHistByMode = historyByModeRef.current;
          const serverNow = getServerNow();
          const staleRoundsToResolve: Array<{ mode: GameTimeOption; period: string; bets: UserBet[] }> = [];

          // Detect if another serverless Vercel container omitted a signed bet placed on a sibling container
          const missingTokenizedBet = userBetsRef.current.some(
            (lb) =>
              lb.userId === uid &&
              Boolean(lb.betToken) &&
              !rawServerBets.some((sb) => sb.id === lb.id)
          );
          if (
            missingTokenizedBet &&
            currentUserRef.current &&
            Date.now() - lastSessionRehydrateAtRef.current > 5000
          ) {
            lastSessionRehydrateAtRef.current = Date.now();
            void syncUserSessionWithServer(currentUserRef.current, true);
          }

          // Merge server bets with local recent/tokenized bets so a poll to another Vercel container NEVER drops bets!
          const combinedBets = mergeUserBets(userBetsRef.current, rawServerBets);

          // Reconcile any bet still tagged 'pending' whose draw result already exists in history or whose round passed!
          const reconciledBets = combinedBets.map((bet) => {
            if (bet.status !== 'pending') return bet;
            const betMode = (bet.mode || 60) as GameTimeOption;
            const modeHistory: DrawResult[] = latestHistByMode?.[betMode] || [];
            const matchedDraw = modeHistory.find((d) => d.period === bet.period);
            if (matchedDraw) {
              const { won, winAmount, profit } = calculateBetWin(bet, matchedDraw);
              const rk = `${betMode}:${bet.period}`;
              if (!resolvingPastSetRef.current.has(rk)) {
                resolvingPastSetRef.current.add(rk);
                const group = staleRoundsToResolve.find(
                  (g) => g.mode === betMode && g.period === bet.period
                );
                if (group) group.bets.push(bet);
                else staleRoundsToResolve.push({ mode: betMode, period: bet.period, bets: [bet] });
              }
              return {
                ...bet,
                status: won ? ('won' as const) : ('lost' as const),
                winAmount: won ? winAmount : 0,
                profit,
              };
            }
            const curPeriodForMode = getPeriodForMode(betMode, serverNow);
            const pastGracePeriod = getPeriodForMode(betMode, serverNow - 4500);
            if (bet.period && curPeriodForMode && bet.period < curPeriodForMode && bet.period <= pastGracePeriod) {
              const rk = `${betMode}:${bet.period}`;
              if (!resolvingPastSetRef.current.has(rk)) {
                resolvingPastSetRef.current.add(rk);
                const group = staleRoundsToResolve.find(
                  (g) => g.mode === betMode && g.period === bet.period
                );
                if (group) group.bets.push(bet);
                else staleRoundsToResolve.push({ mode: betMode, period: bet.period, bets: [bet] });
              }
            }
            return bet;
          });

          userBetsRef.current = reconciledBets;
          setUserBets(reconciledBets);

          // Ensure server persists settlement & credits balance for any past-due pending rounds
          if (staleRoundsToResolve.length > 0 && currentUserRef.current) {
            let savedBalTok = '';
            try {
              savedBalTok = localStorage.getItem('muna_balance_token') || '';
            } catch {
              savedBalTok = '';
            }
            for (const item of staleRoundsToResolve.slice(0, 4)) {
              void apiFetch(getApiUrl('/api/draw/resolve'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  mode: item.mode,
                  period: item.period,
                  userId: currentUserRef.current.id,
                  user: currentUserRef.current,
                  balanceToken: savedBalTok,
                  pendingBets: item.bets,
                  forceToken: forceTokensRef.current[item.mode],
                  forceTokens: forceTokensRef.current,
                }),
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((resData) => {
                  if (!resData || resData.pending) return;
                  if (resData.balanceToken) {
                    try {
                      localStorage.setItem('muna_balance_token', String(resData.balanceToken));
                    } catch {
                      // ignore
                    }
                  }
                  if (resData.forcedOutcomes || resData.forcedNumbers || resData.forceTokens) {
                    applyServerForcedMaps(
                      resData.forcedOutcomes,
                      resData.forcedNumbers,
                      false,
                      resData.forceTokens
                    );
                  }
                  if (resData.history && Array.isArray(resData.history)) {
                    const mergedHist = {
                      ...historyByModeRef.current,
                      [item.mode]: mergeHistoryLists(
                        item.mode,
                        historyByModeRef.current[item.mode] || [],
                        resData.history,
                        true
                      ),
                    };
                    historyByModeRef.current = mergedHist;
                    setHistoryByMode(mergedHist);
                  }
                  if (typeof resData.balance === 'number' && betInFlightRef.current === 0) {
                    lastServerBalanceUpdatedAtRef.current = Date.now();
                    balanceRef.current = resData.balance;
                    setBalance(resData.balance);
                  }
                  if (Array.isArray(resData.bets)) {
                    const nextMergedBets = mergeUserBets(
                      userBetsRef.current,
                      resData.bets as UserBet[]
                    );
                    userBetsRef.current = nextMergedBets;
                    setUserBets(nextMergedBets);
                  }
                })
                .catch(() => {});
            }
          }

          // If a pending bet just settled on server/history while SSE was missed, show Win/Loss modal right now
          if (prevPending.length > 0) {
            const newlySettled = reconciledBets.filter((sb) =>
              prevPending.some((pb) => pb.id === sb.id && sb.status !== 'pending')
            );
            if (newlySettled.length > 0) {
              const first = newlySettled[0];
              const betMode = (first.mode || 60) as GameTimeOption;
              const settledKey = `${betMode}:${first.period}`;
              if (!settledPeriodsRef.current.has(settledKey)) {
                const sameRoundBets = newlySettled.filter(
                  (b) => (b.mode || 60) === betMode && b.period === first.period
                );
                const modeHistory: DrawResult[] =
                  latestHistByMode?.[betMode] || [];
                const matchedDraw = modeHistory.find((d) => d.period === first.period);

                if (matchedDraw) {
                  settledPeriodsRef.current.add(settledKey);
                  const totalBetAmount = sameRoundBets.reduce((s, b) => s + b.totalAmount, 0);
                  const totalReturn =
                    Math.round(sameRoundBets.reduce((s, b) => s + (b.winAmount || 0), 0) * 100) /
                    100;
                  const totalProfit =
                    Math.round((totalReturn - totalBetAmount) * 100) / 100;
                  const anyWon = sameRoundBets.some((b) => b.status === 'won');
                  setLatestRoundSummary({
                    result: matchedDraw,
                    roundBets: sameRoundBets,
                    totalReturn,
                    totalProfit,
                    totalBetAmount,
                    isWinner: anyWon,
                    hasBet: true,
                  });
                  setIsWinModalOpen(true);
                }
              }
            }
          }
        }
        if (typeof data.referralEarnings === 'number') {
          setReferralEarnings(data.referralEarnings);
        }
        if (typeof data.invitedCount === 'number') {
          setInvitedCount(data.invitedCount);
        }
      }
    } catch {
      // ignore
    }
  };

  // Sync existing session on mount + SSE live real-time stream (stays logged in across refresh!)
  useEffect(() => {
    void calibrateServerClock(getApiUrl);
    const initialUser = currentUserRef.current;
    if (initialUser) {
      void syncUserSessionWithServer(initialUser, true);
    } else {
      syncPlayerState();
    }

    if (isAdminAuthRef.current) {
      fetchAdminState();
    }
  }, []);

  useEffect(() => {
    const uid = currentUser?.id || '';
    const es = new EventSource(getApiUrl(`/api/stream${uid ? `?userId=${encodeURIComponent(uid)}` : ''}`));

    es.addEventListener('connected', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (typeof data.serverTime === 'number' && !getClockSyncState().calibrated) {
          setServerTimeOffset(data.serverTime);
        }
        void calibrateServerClock(getApiUrl);
        if (data.commitHashes) setCommitHashes((prev) => ({ ...prev, ...data.commitHashes }));
        if (data.serverless) {
          es.close();
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('ping', () => {
      // Keep-alive heartbeat only — never overwrite RTT-calibrated clock from buffered SSE frames
    });

    es.addEventListener('forced_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data);
        if (typeof data.serverTime === 'number' && !getClockSyncState().calibrated) {
          setServerTimeOffset(data.serverTime);
        }
        applyServerForcedMaps(data.forcedOutcomes, data.forcedNumbers, false, data.forceTokens);
      } catch {
        // ignore
      }
    });

    es.addEventListener('balance_updated', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          userId?: string;
          balance?: number;
          balanceUpdatedAt?: number;
        };
        if (
          data.userId &&
          data.userId === currentUserRef.current?.id &&
          typeof data.balance === 'number' &&
          betInFlightRef.current === 0
        ) {
          playerSyncSeqRef.current += 1;
          lastServerBalanceUpdatedAtRef.current =
            typeof data.balanceUpdatedAt === 'number' ? data.balanceUpdatedAt : Date.now();
          balanceRef.current = data.balance;
          setBalance(data.balance);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('user_deleted', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          userId?: string;
          phone?: string;
        };
        const active = currentUserRef.current;
        if (
          active &&
          (data.userId === active.id ||
            (data.phone && normalizePhoneKey(data.phone) === normalizePhoneKey(active.phone)))
        ) {
          deletedUserIdsRef.current.add(active.id);
          const cp = normalizePhoneKey(active.phone);
          if (cp) deletedPhonesRef.current.add(cp);
          persistDeletedTombstones();
          purgeActiveSession(new Set([active.id]), cp ? new Set([cp]) : undefined);
          showToast('Your account was removed and blocked by Admin.');
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('state_changed', () => {
      syncPlayerState(currentUserRef.current?.id);
      if (isAdminAuthRef.current) {
        fetchAdminState();
      }
    });

    es.addEventListener('round_settled', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          serverTime?: number;
          mode: GameTimeOption;
          period: string;
          result: DrawResult;
          commitHashes?: Partial<Record<GameTimeOption, string>>;
          forcedNumbers?: Record<GameTimeOption, number | null>;
          forcedOutcomes?: Record<GameTimeOption, ForcedOutcomeSpec | null>;
          settledByUser?: Record<
            string,
            {
              bets: UserBet[];
              totalReturn: number;
              totalProfit: number;
              totalBetAmount: number;
              anyWon: boolean;
              newBalance: number;
            }
          >;
        };

        if (typeof data.serverTime === 'number' && !getClockSyncState().calibrated) {
          setServerTimeOffset(data.serverTime);
        }
        if (data.commitHashes) setCommitHashes((prev) => ({ ...prev, ...data.commitHashes }));
        applyServerForcedMaps(
          data.forcedOutcomes,
          data.forcedNumbers,
          true,
          (data as { forceTokens?: Record<GameTimeOption, string | null> }).forceTokens
        );

        if (data.result && data.mode) {
          setHistoryByMode((prev) => {
            const nextList = mergeHistoryLists(data.mode, prev[data.mode] || [], [data.result], true);
            const next = { ...prev, [data.mode]: nextList };
            historyByModeRef.current = next;
            return next;
          });
        }

        const activeUser = currentUserRef.current;
        const settledKey = `${data.mode}:${data.period}`;
        if (
          activeUser &&
          data.settledByUser?.[activeUser.id] &&
          !settledPeriodsRef.current.has(settledKey)
        ) {
          settledPeriodsRef.current.add(settledKey);
          playerSyncSeqRef.current += 1;
          lastServerBalanceUpdatedAtRef.current = Date.now();
          const settled = data.settledByUser[activeUser.id];
          balanceRef.current = settled.newBalance;
          setBalance(settled.newBalance);

          const nextBets = mergeUserBets(userBetsRef.current, settled.bets);
          userBetsRef.current = nextBets;
          setUserBets(nextBets);

          setLatestRoundSummary({
            result: data.result,
            roundBets: settled.bets,
            totalReturn: settled.totalReturn,
            totalProfit: settled.totalProfit,
            totalBetAmount: settled.totalBetAmount,
            isWinner: settled.anyWon,
            hasBet: true,
          });
          setIsWinModalOpen(true);
        }

        if (isAdminAuthRef.current) {
          fetchAdminState();
        }
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [currentUser?.id]);

  // Keep every device 100% in sync (fast background poll + NTP clock calibration + tab focus/visibility resume)
  useEffect(() => {
    void calibrateServerClock(getApiUrl);
    const syncAll = () => {
      const uid = currentUserRef.current?.id;
      if (uid) {
        syncPlayerState(uid);
      }
      if (
        isAdminAuthRef.current &&
        Date.now() - lastAdminFetchAtRef.current >= 4500
      ) {
        void fetchAdminState();
      }
    };
    const recalibrateAndSync = () => {
      void calibrateServerClock(getApiUrl);
      syncAll();
    };
    const id = setInterval(syncAll, 1500);
    const clockCalId = setInterval(() => {
      void calibrateServerClock(getApiUrl);
    }, 20000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        recalibrateAndSync();
      }
    };
    window.addEventListener('focus', recalibrateAndSync);
    window.addEventListener('online', recalibrateAndSync);
    document.addEventListener('visibilitychange', onVisible);
    const unregisterReconnect = registerApiReconnectHandler(async () => {
      await calibrateServerClock(getApiUrl);
      const active = currentUserRef.current;
      let ok = true;
      if (active) {
        ok = await syncUserSessionWithServer(active, true);
      }
      await syncPlayerState(active?.id);
      if (isAdminAuthRef.current) {
        await fetchAdminState(undefined, true);
      }
      if (ok) {
        showToast(language === 'ur' ? 'سیشن ٹوکن کامیابی سے ری کنیکٹ ہو گیا!' : 'Session token re-synced!');
      }
      return ok;
    });
    return () => {
      clearInterval(id);
      clearInterval(clockCalId);
      window.removeEventListener('focus', recalibrateAndSync);
      window.removeEventListener('online', recalibrateAndSync);
      document.removeEventListener('visibilitychange', onVisible);
      unregisterReconnect();
    };
  }, [currentUser?.id]);

  // Live polling fallback when Admin Panel is open (2.5s keeps UI ultra-responsive on mobile)
  useEffect(() => {
    if (!isAdminOpen || !isAdminAuthenticated) return;
    if (Date.now() - lastAdminFetchAtRef.current > 1500) {
      void fetchAdminState();
    }
    const id = setInterval(() => {
      void fetchAdminState();
    }, 2500);
    return () => clearInterval(id);
  }, [isAdminOpen, isAdminAuthenticated]);

  // Firebase Auth listener for live cross-device Firestore subscriptions
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUid(fbUser?.uid || null);
    });
    return () => unsub();
  }, []);

  // Shared Firestore live draw results across all connected devices
  useEffect(() => {
    if (!firebaseUid || !isFirebaseVerifiedUser()) return;
    return subscribeDrawsFirestore((mode, draws) => {
      if (!draws || draws.length === 0) return;
      setHistoryByMode((prev) => {
        const existing = prev[mode] || [];
        const map = new Map<string, DrawResult>();
        for (const item of existing) {
          if (item?.period) map.set(item.period, item);
        }
        for (const item of draws) {
          if (item?.period) {
            const cur = map.get(item.period);
            if (!cur || !cur.commitHash) {
              map.set(item.period, item);
            }
          }
        }
        const merged = Array.from(map.values())
          .sort((a, b) => b.period.localeCompare(a.period))
          .slice(0, 80);
        const next = { ...prev, [mode]: merged };
        historyByModeRef.current = next;
        return next;
      });
    });
  }, [firebaseUid]);

  // Player Firestore live state (balance, profile, deposit/withdraw status, bets)
  useEffect(() => {
    if (!firebaseUid || !currentUser?.id || currentUser.id !== firebaseUid || !isFirebaseVerifiedUser()) {
      fsPlayerTxsRef.current = [];
      return;
    }
    return subscribePlayerFirestoreState(firebaseUid, {
      onUserUpdate: (patch) => {
        if (typeof patch.balance === 'number' && betInFlightRef.current === 0) {
          lastServerBalanceUpdatedAtRef.current = Date.now();
          balanceRef.current = patch.balance;
          setBalance(patch.balance);
        }
        setCurrentUser((prev) =>
          prev && prev.id === firebaseUid
            ? {
                ...prev,
                fullName: patch.fullName || prev.fullName,
                phone: patch.phone || prev.phone,
                email: patch.email || prev.email,
                referralEarnings:
                  typeof patch.referralEarnings === 'number'
                    ? patch.referralEarnings
                    : prev.referralEarnings,
                vipXp:
                  typeof patch.vipXp === 'number'
                    ? Math.max(prev.vipXp || 0, patch.vipXp)
                    : prev.vipXp,
                equippedBadgeLevel:
                  typeof patch.equippedBadgeLevel === 'number'
                    ? patch.equippedBadgeLevel
                    : prev.equippedBadgeLevel,
              }
            : prev
        );
      },
      onTransactionsUpdate: (fsTxs) => {
        fsPlayerTxsRef.current = fsTxs;
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsTxs));
      },
      onBetsUpdate: (fsBets) => {
        if (fsBets.length === 0) return;
        const map = new Map<string, UserBet>();
        for (const b of [...fsBets, ...userBetsRef.current]) {
          if (!b?.id) continue;
          const prev = map.get(b.id);
          if (!prev || (prev.status === 'pending' && b.status !== 'pending')) {
            map.set(b.id, b);
          }
        }
        const merged = Array.from(map.values())
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
          .slice(0, 120);
        userBetsRef.current = merged;
        setUserBets(merged);
      },
    });
  }, [firebaseUid, currentUser?.id]);

  // Admin Firestore live subscription (merges cloud users/txs/bets/rigging with server state & hydrates cold backend)
  useEffect(() => {
    if (!firebaseUid || !isAdminAuthenticated || !isFirebaseAdminSession()) {
      fsAdminUsersRef.current = [];
      fsAdminTxsRef.current = [];
      fsAdminBetsRef.current = [];
      return;
    }
    let cloudHydrateTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleCloudToServerSync = () => {
      if (cloudHydrateTimer) clearTimeout(cloudHydrateTimer);
      cloudHydrateTimer = setTimeout(() => {
        void apiFetch(getApiUrl('/api/admin/sync-cloud'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pin: adminPinRef.current || '786',
            users: fsAdminUsersRef.current,
            transactions: fsAdminTxsRef.current,
            bets: fsAdminBetsRef.current,
          }),
        }).catch(() => {});
      }, 600);
    };
    const unsub = subscribeAdminFirestore({
      onUsers: (fsUsers) => {
        fsAdminUsersRef.current = fsUsers.filter((u) => !isUserDeletedLocally(u));
        recomputeMergedAdminUsers();
        setLastAdminSyncedAt(Date.now());
        scheduleCloudToServerSync();
      },
      onTransactions: (fsTxs) => {
        fsAdminTxsRef.current = fsTxs;
        recomputeMergedAdminTransactions();
        setLastAdminSyncedAt(Date.now());
        scheduleCloudToServerSync();
      },
      onBets: (fsBets) => {
        fsAdminBetsRef.current = fsBets;
        recomputeMergedAdminBets();
        scheduleCloudToServerSync();
      },
      onGameModes: (fsOutcomes, fsNumbers, winPct) => {
        applyServerForcedMaps(fsOutcomes, fsNumbers);
        if (typeof winPct === 'number') setWinRatePercent(winPct);
      },
    });
    return () => {
      if (cloudHydrateTimer) clearTimeout(cloudHydrateTimer);
      unsub();
    };
  }, [firebaseUid, isAdminAuthenticated]);



  const [latestRoundSummary, setLatestRoundSummary] = useState<{
    result: DrawResult | null;
    roundBets: UserBet[];
    totalReturn: number;
    totalProfit: number;
    totalBetAmount: number;
    isWinner: boolean;
    hasBet: boolean;
  }>({
    result: null,
    roundBets: [],
    totalReturn: 0,
    totalProfit: 0,
    totalBetAmount: 0,
    isWinner: false,
    hasBet: false
  });

  // Floating notification / Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // 6. Continuous Synchronized Game Countdown Timer (Uses server-calibrated UTC time across all devices)
  useEffect(() => {
    const tick = () => {
      const now = getServerNow();
      const syncState = getClockSyncState();
      const modes: GameTimeOption[] = [30, 60, 180, 300];

      // If clock calibration snapped a skewed device clock by >= 1.2s, realign periods without firing bogus completions
      if (syncState.resyncEpoch !== seenResyncEpochRef.current) {
        seenResyncEpochRef.current = syncState.resyncEpoch;
        modes.forEach((m) => {
          lastPeriodPerModeRef.current[m] = getPeriodForMode(m, now);
        });
      }

      const currentMode = gameTimeRef.current;
      const remaining = getSecondsRemainingForMode(currentMode, now);
      const period = getPeriodForMode(currentMode, now);

      if (remaining !== lastRenderedSecondRef.current) {
        lastRenderedSecondRef.current = remaining;
        setSecondsRemaining(remaining);
      }
      if (period !== lastRenderedPeriodRef.current) {
        lastRenderedPeriodRef.current = period;
        setCurrentPeriod(period);
      }

      const isInLiveGame = !isLoadingSplashRef.current && isUserSignedInRef.current;

      // "ٹوم ٹوم ٹوم ٹوم" (Toom Toom) sound on last 5 seconds (5, 4, 3, 2, 1) — only when inside live game
      if (isInLiveGame && remaining <= 5 && remaining >= 1) {
        if (lastPlayedSecondRef.current !== remaining) {
          lastPlayedSecondRef.current = remaining;
          soundManager.playToom(remaining);
        }
      } else {
        lastPlayedSecondRef.current = -1;
      }

      // Check all 4 modes (30, 60, 180, 300) so they all continue advancing in real-time
      modes.forEach((mode) => {
        const modePeriod = getPeriodForMode(mode, now);
        const lastPeriodForThisMode = lastPeriodPerModeRef.current[mode];
        if (lastPeriodForThisMode && lastPeriodForThisMode !== modePeriod) {
          lastPeriodPerModeRef.current[mode] = modePeriod;
          if (isInLiveGame && mode === currentMode) {
            soundManager.playBadaToom();
          }
          handleRoundComplete(lastPeriodForThisMode, mode);
        } else if (!lastPeriodForThisMode) {
          lastPeriodPerModeRef.current[mode] = modePeriod;
        }
      });
    };

    tick();
    const interval = setInterval(tick, 120);

    return () => clearInterval(interval);
  }, []);

  // Authoritative Server-Synced Round Completion and Settlement logic
  const handleRoundComplete = async (finishedPeriod: string, mode: GameTimeOption) => {
    let completedResult: DrawResult | null = null;
    let serverHistory: DrawResult[] | null = null;
    let serverBalance: number | undefined;
    let serverBets: UserBet[] | undefined;

    // Wait briefly if a bet POST is currently in flight so pendingForRound receives server betToken
    let waitedMs = 0;
    while (betInFlightRef.current > 0 && waitedMs < 1200) {
      await new Promise((r) => setTimeout(r, 80));
      waitedMs += 80;
    }

    const pendingForRound = userBetsRef.current.filter(
      (b) => (b.mode || 60) === mode && b.period === finishedPeriod && b.status === 'pending'
    );
    let savedBalanceToken = '';
    try {
      savedBalanceToken = localStorage.getItem('muna_balance_token') || '';
    } catch {
      savedBalanceToken = '';
    }

    const wasForcedNonPersistent = Boolean(
      forcedOutcomesRef.current[mode] &&
        !forcedOutcomesRef.current[mode]?.persistent &&
        (!forcedOutcomesRef.current[mode]?.targetPeriod ||
          finishedPeriod >= forcedOutcomesRef.current[mode]!.targetPeriod!)
    );

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const latestPendingForRound = userBetsRef.current.filter(
          (b) => (b.mode || 60) === mode && b.period === finishedPeriod && b.status === 'pending'
        );
        const mergedPendingMap = new Map<string, UserBet>();
        for (const pb of [...pendingForRound, ...latestPendingForRound]) {
          if (pb?.id) mergedPendingMap.set(pb.id, pb);
        }
        const t0 = performance.now();
        const res = await apiFetch(getApiUrl('/api/draw/resolve'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            period: finishedPeriod,
            userId: currentUserRef.current?.id,
            user: currentUserRef.current,
            balanceToken: savedBalanceToken,
            pendingBets: Array.from(mergedPendingMap.values()),
            forceToken: forceTokensRef.current[mode],
            forceTokens: forceTokensRef.current,
          }),
        });
        const rttMs = Math.max(0, performance.now() - t0);
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
        if (isStaticMissingApiResponse(res, data)) {
          break;
        }
        if (res.ok && data) {
          if (typeof data.serverTime === 'number') setServerTimeOffset(data.serverTime, rttMs);
          if (data.commitHashes) setCommitHashes((prev) => ({ ...prev, ...data.commitHashes }));
          if (data.balanceToken) {
            savedBalanceToken = String(data.balanceToken);
            try {
              localStorage.setItem('muna_balance_token', savedBalanceToken);
            } catch {
              // ignore
            }
          }
          if (data.pending) {
            if (data.forcedOutcomes || data.forcedNumbers || data.forceTokens) {
              applyServerForcedMaps(
                data.forcedOutcomes,
                data.forcedNumbers,
                false,
                data.forceTokens
              );
            }
            const waitMs = Math.min(Math.max(400, Number(data.retryAfterMs) || 600), 2200);
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          if (data.forcedOutcomes || data.forcedNumbers || data.forceTokens) {
            applyServerForcedMaps(data.forcedOutcomes, data.forcedNumbers, true, data.forceTokens);
          } else if (wasForcedNonPersistent) {
            forceTokensRef.current = { ...forceTokensRef.current, [mode]: null };
            applyServerForcedMaps(
              { ...forcedOutcomesRef.current, [mode]: null },
              { ...forcedNumbersRef.current, [mode]: null },
              true,
              forceTokensRef.current
            );
          }
          completedResult = data.result;
          serverHistory = data.history;
          serverBalance = data.balance;
          serverBets = data.bets;
          break;
        }
      } catch {
        // retry cleanly
      }
      await new Promise((r) => setTimeout(r, 400));
    }

    if (!completedResult) {
      await syncPlayerState(currentUserRef.current?.id);
      const syncedMatch = (historyByModeRef.current[mode] || []).find(
        (p) => p.period === finishedPeriod
      );
      if (syncedMatch) {
        completedResult = syncedMatch;
      } else {
        // Pure deterministic fallback aligned across all devices if server unreachable
        const forcedSpec = forcedOutcomesRef.current[mode];
        const forcedNum = forcedNumbersRef.current[mode];
        const specActive =
          forcedSpec && (!forcedSpec.targetPeriod || finishedPeriod >= forcedSpec.targetPeriod);

        let chosenNum: number | null = null;
        if (specActive && forcedSpec.kind === 'number' && typeof forcedSpec.number === 'number' && forcedSpec.number >= 0 && forcedSpec.number <= 9) {
          chosenNum = forcedSpec.number;
        } else if (specActive && forcedSpec.kind === 'bigSmall' && (forcedSpec.bigSmall === 'Big' || forcedSpec.bigSmall === 'Small')) {
          const pool = forcedSpec.bigSmall === 'Big' ? [5, 6, 7, 8, 9] : [0, 1, 2, 3, 4];
          chosenNum = pool[deterministicNumberForSeed(`${mode}:${finishedPeriod}:pool`) % pool.length];
        } else if (specActive && forcedSpec.kind === 'color' && forcedSpec.color) {
          const pool =
            forcedSpec.color === 'green'
              ? [1, 3, 7, 9]
              : forcedSpec.color === 'red'
              ? [2, 4, 6, 8]
              : [0, 5];
          chosenNum = pool[deterministicNumberForSeed(`${mode}:${finishedPeriod}:pool`) % pool.length];
        } else if (forcedNum !== null && forcedNum !== undefined && forcedNum >= 0 && forcedNum <= 9) {
          chosenNum = forcedNum;
        }

        if (chosenNum !== null) {
          completedResult = {
            period: finishedPeriod,
            number: chosenNum,
            bigSmall: getBigSmallForNumber(chosenNum),
            colors: getColorsForNumber(chosenNum),
            isManualOverride: true,
            timestamp: Date.now()
          };
        } else {
          const detNum = deterministicNumberForSeed(`${mode}:${finishedPeriod}`);
          completedResult = {
            period: finishedPeriod,
            number: detNum,
            bigSmall: getBigSmallForNumber(detNum),
            colors: getColorsForNumber(detNum),
            timestamp: Date.now()
          };
        }
        if (wasForcedNonPersistent) {
          forceTokensRef.current = { ...forceTokensRef.current, [mode]: null };
          applyServerForcedMaps(
            { ...forcedOutcomesRef.current, [mode]: null },
            { ...forcedNumbersRef.current, [mode]: null },
            true,
            forceTokensRef.current
          );
        }
      }
    }

    if (completedResult && isFirebaseAdminSession()) {
      void adminPublishDrawFirestore(mode, completedResult).catch(() => {});
      if (wasForcedNonPersistent && !forcedOutcomesRef.current[mode]) {
        void adminSetGameModeFirestore({ mode, spec: null, winRatePercent }).catch(() => {});
      }
    }

    // Update historyByMode using deduplicated merge (never lose recent draws)
    setHistoryByMode((prev) => {
      const incomingList = serverHistory && Array.isArray(serverHistory)
        ? completedResult && !serverHistory.some((r) => r.period === completedResult!.period)
          ? [completedResult, ...serverHistory]
          : serverHistory
        : completedResult
        ? [completedResult]
        : [];
      const nextModeHistory = mergeHistoryLists(mode, prev[mode] || [], incomingList, true);
      const next = { ...prev, [mode]: nextModeHistory };
      historyByModeRef.current = next;
      return next;
    });

    const settledKey = `${mode}:${finishedPeriod}`;

    // If SSE already showed WinModal for this period, only reconcile balance/bets
    if (settledPeriodsRef.current.has(settledKey)) {
      if (typeof serverBalance === 'number' && betInFlightRef.current === 0) {
        playerSyncSeqRef.current += 1;
        lastServerBalanceUpdatedAtRef.current = Date.now();
        balanceRef.current = serverBalance;
        setBalance(serverBalance);
      }
      if (Array.isArray(serverBets)) {
        const merged = mergeUserBets(userBetsRef.current, serverBets);
        userBetsRef.current = merged;
        setUserBets(merged);
      }
      return;
    }

    const liveRoundBets = userBetsRef.current.filter(
      (b) => (b.mode || 60) === mode && b.period === finishedPeriod
    );
    const hadLocalPendingBet = liveRoundBets.some((b) => b.status === 'pending') || pendingForRound.length > 0;
    const serverRoundBets = serverBets
      ? serverBets.filter((b) => (b.mode || 60) === mode && b.period === finishedPeriod)
      : [];

    if (serverBets && (serverRoundBets.length > 0 || pendingForRound.length > 0 || liveRoundBets.length > 0)) {
      settledPeriodsRef.current.add(settledKey);
      playerSyncSeqRef.current += 1;

      // Merge any local pending bets missing from serverRoundBets, and NEVER allow a bet
      // for a completed result to remain 'pending' (prevents false Loss popup/notification).
      const roundMap = new Map<string, UserBet>();
      for (const b of serverRoundBets) {
        if (b?.id) roundMap.set(b.id, b);
      }
      for (const lb of [...liveRoundBets, ...pendingForRound]) {
        if (lb?.id && !roundMap.has(lb.id)) {
          const isDupOfServer = !lb.betToken && serverRoundBets.some(
            (sb) =>
              sb.category === lb.category &&
              String(sb.selection) === String(lb.selection) &&
              Number(sb.totalAmount) === Number(lb.totalAmount)
          );
          if (!isDupOfServer) roundMap.set(lb.id, lb);
        }
      }

      let localExtraWin = 0;
      const settledRoundBets: UserBet[] = Array.from(roundMap.values()).map((b) => {
        if (b.status === 'pending' && completedResult) {
          const { won, winAmount, profit } = calculateBetWin(b, completedResult);
          if (won) localExtraWin += winAmount;
          return {
            ...b,
            status: won ? ('won' as const) : ('lost' as const),
            winAmount: won ? winAmount : 0,
            profit,
          };
        }
        return b;
      });

      const nextAllBets = mergeUserBets(userBetsRef.current, [...settledRoundBets, ...serverBets]);

      const roundTotalBetAmount = settledRoundBets.reduce((s, b) => s + b.totalAmount, 0);
      const roundTotalReturn = Math.round(
        settledRoundBets.reduce((s, b) => s + (b.winAmount || 0), 0) * 100
      ) / 100;
      const roundTotalProfit = Math.round((roundTotalReturn - roundTotalBetAmount) * 100) / 100;
      const anyWon = settledRoundBets.some((b) => b.status === 'won');

      userBetsRef.current = nextAllBets;
      setUserBets(nextAllBets);

      if (typeof serverBalance === 'number') {
        const reconciledBal =
          localExtraWin > 0 && serverRoundBets.every((b) => b.status === 'pending')
            ? Math.round((serverBalance + localExtraWin) * 100) / 100
            : serverBalance;
        lastServerBalanceUpdatedAtRef.current = Date.now();
        balanceRef.current = reconciledBal;
        setBalance(reconciledBal);
      } else if (localExtraWin > 0) {
        const nextBal = Math.round((balanceRef.current + localExtraWin) * 100) / 100;
        balanceRef.current = nextBal;
        setBalance(nextBal);
      }

      setLatestRoundSummary({
        result: completedResult,
        roundBets: settledRoundBets,
        totalReturn: roundTotalReturn,
        totalProfit: roundTotalProfit,
        totalBetAmount: roundTotalBetAmount,
        isWinner: anyWon,
        hasBet: true,
      });
      setIsWinModalOpen(true);
      return;
    }

    // Fallback pure settlement if offline
    if (hadLocalPendingBet) {
      settledPeriodsRef.current.add(settledKey);
      const currentBets = userBetsRef.current;
      let roundTotalBetAmount = 0;
      let roundTotalReturn = 0;
      let roundTotalProfit = 0;
      let anyWon = false;
      const settledRoundBets: UserBet[] = [];

      const updatedBets = currentBets.map((bet) => {
        if ((bet.mode || 60) === mode && bet.period === finishedPeriod && bet.status === 'pending') {
          roundTotalBetAmount += bet.totalAmount;
          const { won, winAmount, profit } = calculateBetWin(bet, completedResult!);
          if (won) {
            anyWon = true;
            roundTotalReturn = Math.round((roundTotalReturn + winAmount) * 100) / 100;
            roundTotalProfit = Math.round((roundTotalProfit + profit) * 100) / 100;
            const updatedBet = { ...bet, status: 'won' as const, winAmount, profit };
            settledRoundBets.push(updatedBet);
            return updatedBet;
          }
          roundTotalProfit = Math.round((roundTotalProfit + profit) * 100) / 100;
          const updatedBet = { ...bet, status: 'lost' as const, winAmount: 0, profit };
          settledRoundBets.push(updatedBet);
          return updatedBet;
        }
        return bet;
      });

      userBetsRef.current = updatedBets;
      setUserBets(updatedBets);

      if (roundTotalReturn > 0) {
        const nextBalance = Math.round((balanceRef.current + roundTotalReturn) * 100) / 100;
        balanceRef.current = nextBalance;
        setBalance(nextBalance);
      }

      if (
        isFirebaseVerifiedUser() &&
        currentUserRef.current?.id &&
        auth.currentUser?.uid === currentUserRef.current.id &&
        settledRoundBets.length > 0
      ) {
        void settleFirestoreBets({
          uid: currentUserRef.current.id,
          settledBets: settledRoundBets,
          newBalance: balanceRef.current,
        }).catch(() => {});
      }

      setLatestRoundSummary({
        result: completedResult,
        roundBets: settledRoundBets,
        totalReturn: roundTotalReturn,
        totalProfit: roundTotalProfit,
        totalBetAmount: roundTotalBetAmount,
        isWinner: anyWon,
        hasBet: true
      });
      setIsWinModalOpen(true);
    }
  };

  // Trigger Bet Modal
  const handleSelectBet = (
    category: BetCategory,
    selection: string | number,
    multiplier: number
  ) => {
    if (secondsRemaining <= 5) {
      showToast(
        language === 'ur'
          ? 'آخری 5 سیکنڈ میں بیٹ کلوز ہو چکی ہے!'
          : 'Betting is locked for the final 5 seconds!'
      );
      return;
    }
    setActiveCategory(category);
    setActiveSelection(selection);
    setSelectedMultiplier(multiplier);
    setIsBetModalOpen(true);
  };

  // Confirm Bet (Immediate Balance Deduction + Server Atomic Persistence)
  const handleConfirmBet = async (contractMoney: number, quantity: number, multiplier: number) => {
    if (secondsRemaining <= 5) {
      showToast(
        language === 'ur'
          ? 'آخری 5 سیکنڈ میں بیٹ کلوز ہو چکی ہے!'
          : 'Betting is locked for the final 5 seconds!'
      );
      return;
    }

    const totalAmount = Math.round(contractMoney * quantity * multiplier * 100) / 100;
    if (totalAmount < 1) {
      showToast(
        language === 'ur'
          ? 'کم سے کم بیٹ 1 روپیہ ہے!'
          : 'Minimum bet is Rs 1!'
      );
      return;
    }

    if (totalAmount > balanceRef.current) {
      setIsDepositOpen(true);
      return;
    }

    // Deduct balance optimistically while server confirms atomic bet
    playerSyncSeqRef.current += 1;
    const preBetBalance = balanceRef.current;
    const nextBalance = Math.max(0, Math.round((preBetBalance - totalAmount) * 100) / 100);
    balanceRef.current = nextBalance;
    setBalance(nextBalance);

    const activePeriodNow = getPeriodForMode(gameTime, getServerNow());
    const tempBet: UserBet = {
      id: `BET-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      userId: currentUser?.id,
      userName: currentUser?.fullName,
      userPhone: currentUser?.phone,
      mode: gameTime,
      period: activePeriodNow,
      category: activeCategory!,
      selection: activeSelection!,
      contractMoney,
      quantity,
      multiplier,
      totalAmount,
      status: 'pending',
      winAmount: 0,
      roundHash: commitHashes[gameTime],
      timestamp: Date.now()
    };

    const prevVipXp = resolveUserVipXp(currentUserRef.current, userBetsRef.current);
    const prevVipLevel = getVipProgress(prevVipXp).currentTier.level;
    const optimisticNextXp = Math.round((prevVipXp + totalAmount) * 100) / 100;
    const optimisticNextProgress = getVipProgress(optimisticNextXp);

    if (currentUserRef.current) {
      const updatedUser: RegisteredUser = {
        ...currentUserRef.current,
        vipXp: optimisticNextXp,
        vipLevel: optimisticNextProgress.currentTier.level,
        maxWithdrawLimit: optimisticNextProgress.currentTier.maxWithdraw,
        equippedBadgeLevel:
          optimisticNextProgress.currentTier.level > prevVipLevel &&
          (currentUserRef.current.equippedBadgeLevel === undefined ||
            currentUserRef.current.equippedBadgeLevel === prevVipLevel)
            ? optimisticNextProgress.currentTier.level
            : currentUserRef.current.equippedBadgeLevel,
      };
      currentUserRef.current = updatedUser;
      setCurrentUser(updatedUser);
    }

    const nextBets = [tempBet, ...userBetsRef.current];
    userBetsRef.current = nextBets;
    setUserBets(nextBets);
    if (optimisticNextProgress.currentTier.level > prevVipLevel) {
      soundManager.playWin();
      showToast(
        language === 'ur'
          ? `مبارک ہو! VIP ${optimisticNextProgress.currentTier.level} (${optimisticNextProgress.currentTier.nameUr}) ان لاک ہو گیا — نئی وڈرا حد Rs ${optimisticNextProgress.currentTier.maxWithdraw.toLocaleString()}`
          : `Level Up! Unlocked VIP ${optimisticNextProgress.currentTier.level} (${optimisticNextProgress.currentTier.name}) — Max Withdraw Rs ${optimisticNextProgress.currentTier.maxWithdraw.toLocaleString()}!`
      );
    } else {
      showToast(
        language === 'ur'
          ? `بیٹ Rs ${totalAmount.toLocaleString()} لگ گئی (+${totalAmount.toLocaleString()} VIP XP)! باقی بیلنس: Rs ${nextBalance.toLocaleString()}`
          : `Bet Rs ${totalAmount.toLocaleString()} placed (+${totalAmount.toLocaleString()} VIP XP)! Remaining: Rs ${nextBalance.toLocaleString()}`
      );
    }

    if (currentUser) {
      betInFlightRef.current += 1;
      try {
        const postBet = () =>
          apiFetch(getApiUrl('/api/bets'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: currentUser.id,
              period: tempBet.period,
              mode: gameTime,
              category: tempBet.category,
              selection: tempBet.selection,
              contractMoney,
              quantity,
              multiplier,
            }),
          });

        let res = await postBet();
        if (res.status === 404) {
          const restored = await syncUserSessionWithServer(currentUser, true);
          if (restored) {
            res = await postBet();
          }
        }
        if (res.status === 403 || res.status === 410) {
          deletedUserIdsRef.current.add(currentUser.id);
          const cp = normalizePhoneKey(currentUser.phone);
          if (cp) deletedPhonesRef.current.add(cp);
          persistDeletedTombstones();
          purgeActiveSession(new Set([currentUser.id]), cp ? new Set([cp]) : undefined);
          showToast('Account removed or blocked by Admin.');
          return;
        }

        if (res.ok) {
          const data = await res.json();
          playerSyncSeqRef.current += 1;
          if (data.balanceToken) {
            try {
              localStorage.setItem('muna_balance_token', String(data.balanceToken));
            } catch {
              // ignore
            }
          }
          if (typeof data.balance === 'number') {
            lastServerBalanceUpdatedAtRef.current =
              typeof data.balanceUpdatedAt === 'number' ? data.balanceUpdatedAt : Date.now();
            balanceRef.current = data.balance;
            setBalance(data.balance);
          }
          if (typeof data.vipXp === 'number' && currentUserRef.current) {
            const syncedUser: RegisteredUser = {
              ...currentUserRef.current,
              vipXp: data.vipXp,
              vipLevel: data.vipLevel,
              equippedBadgeLevel: data.equippedBadgeLevel,
              maxWithdrawLimit: data.maxWithdrawLimit,
            };
            currentUserRef.current = syncedUser;
            setCurrentUser(syncedUser);
          }
          if (data.bet) {
            const replaced = userBetsRef.current.map((b) =>
              b.id === tempBet.id ? data.bet : b
            );
            userBetsRef.current = replaced;
            setUserBets(replaced);
          }
          if (isFirebaseVerifiedUser() && auth.currentUser?.uid === currentUser.id) {
            const committedBet = (data.bet || tempBet) as UserBet;
            const liveXp =
              typeof data.vipXp === 'number' ? data.vipXp : optimisticNextXp;
            const liveBadge =
              typeof data.equippedBadgeLevel === 'number'
                ? data.equippedBadgeLevel
                : getVipProgress(liveXp).currentTier.level;
            void createFirestoreBet({
              uid: currentUser.id,
              userName: currentUser.fullName,
              userPhone: currentUser.phone,
              bet: committedBet,
              nextBalance:
                typeof data.balance === 'number' ? data.balance : balanceRef.current,
              nextVipXp: liveXp,
              nextBadgeLevel: liveBadge,
            }).catch(() => {});
          }
        } else if (res.status === 400) {
          const errData = await res.json().catch(() => ({}));
          if (typeof errData.balance === 'number') {
            playerSyncSeqRef.current += 1;
            lastServerBalanceUpdatedAtRef.current = Date.now();
            balanceRef.current = errData.balance;
            setBalance(errData.balance);
            const reverted = userBetsRef.current.filter((b) => b.id !== tempBet.id);
            userBetsRef.current = reverted;
            setUserBets(reverted);
            setIsDepositOpen(true);
          }
        } else if (isFirebaseVerifiedUser() && auth.currentUser?.uid === currentUser.id) {
          void createFirestoreBet({
            uid: currentUser.id,
            userName: currentUser.fullName,
            userPhone: currentUser.phone,
            bet: tempBet,
            nextBalance: balanceRef.current,
            nextVipXp: optimisticNextXp,
            nextBadgeLevel:
              currentUserRef.current?.equippedBadgeLevel ??
              optimisticNextProgress.currentTier.level,
          }).catch(() => {});
        }
      } catch {
        if (isFirebaseVerifiedUser() && auth.currentUser?.uid === currentUser.id) {
          void createFirestoreBet({
            uid: currentUser.id,
            userName: currentUser.fullName,
            userPhone: currentUser.phone,
            bet: tempBet,
            nextBalance: balanceRef.current,
            nextVipXp: optimisticNextXp,
            nextBadgeLevel:
              currentUserRef.current?.equippedBadgeLevel ??
              optimisticNextProgress.currentTier.level,
          }).catch(() => {});
        }
      } finally {
        betInFlightRef.current = Math.max(0, betInFlightRef.current - 1);
      }
    }
  };

  // Deposit Handler (Syncs globally to Server DB & Firestore with verified return status)
  const handleDepositSuccess = async (
    amount: number,
    tx: PaymentTransaction,
    autoCredited: boolean
  ): Promise<{ ok: boolean; error?: string; tx?: PaymentTransaction }> => {
    const user = currentUserRef.current;
    if (!user) {
      return { ok: false, error: 'Please sign in first before submitting a deposit.' };
    }

    const enrichedTx: PaymentTransaction = {
      ...tx,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
      accountTitle: user.fullName || tx.accountTitle,
    };

    const useFirestore = Boolean(isFirebaseVerifiedUser() && auth.currentUser?.uid === user.id);
    playerSyncSeqRef.current += 1;

    try {
      const postDeposit = () =>
        apiFetch(getApiUrl('/api/transactions/deposit'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user.id,
            userPhone: user.phone,
            amount: enrichedTx.amount,
            bonusAmount: enrichedTx.bonusAmount || 0,
            method: enrichedTx.method,
            accountNumber: enrichedTx.accountNumber,
            trxId: enrichedTx.trxId,
            screenshotUrl: enrichedTx.screenshotUrl,
            note: enrichedTx.note,
            autoCredit: autoCredited,
          }),
        });

      let res = await postDeposit();
      if (res.status === 404) {
        const restored = await syncUserSessionWithServer(user, true);
        if (restored) {
          res = await postDeposit();
        }
      }

      if (res.status === 403 || res.status === 410) {
        deletedUserIdsRef.current.add(user.id);
        const cp = normalizePhoneKey(user.phone);
        if (cp) deletedPhonesRef.current.add(cp);
        persistDeletedTombstones();
        purgeActiveSession(new Set([user.id]), cp ? new Set([cp]) : undefined);
        return { ok: false, error: 'Your account has been blocked or removed by Admin.' };
      }

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const parsedBody = ct.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && parsedBody && !isStaticMissingApiResponse(res, parsedBody)) {
        const data = parsedBody;
        playerSyncSeqRef.current += 1;
        if (data.balanceToken) {
          try {
            localStorage.setItem('muna_balance_token', String(data.balanceToken));
          } catch {
            // ignore
          }
        }
        if (typeof data.balance === 'number') {
          lastServerBalanceUpdatedAtRef.current =
            typeof data.balanceUpdatedAt === 'number' ? data.balanceUpdatedAt : Date.now();
          balanceRef.current = data.balance;
          setBalance(data.balance);
        }
        const savedTx: PaymentTransaction = data.tx || enrichedTx;
        serverPlayerTxsRef.current = [
          savedTx,
          ...serverPlayerTxsRef.current.filter((t) => t.id !== savedTx.id),
        ];
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));

        if (useFirestore) {
          void createFirestoreDeposit({
            uid: user.id,
            userName: user.fullName,
            userPhone: user.phone,
            tx: savedTx,
          }).catch(() => {});
        }
        if (isAdminAuthRef.current) {
          void fetchAdminState();
        }
        const bonusPart = enrichedTx.bonusAmount && enrichedTx.bonusAmount > 0 ? enrichedTx.bonusAmount : 0;
        showToast(
          autoCredited
            ? bonusPart > 0
              ? `Rs ${enrichedTx.amount.toLocaleString()} + Rs ${bonusPart.toLocaleString()} (Bonus) = Rs ${amount.toLocaleString()} credited!`
              : `Rs ${amount.toLocaleString()} auto-credited successfully!`
            : 'Deposit submitted! Balance will be credited upon admin approval.'
        );
        return { ok: true, tx: savedTx };
      }

      if (isStaticMissingApiResponse(res, parsedBody)) {
        const nextBal = autoCredited
          ? Math.round((balanceRef.current + amount) * 100) / 100
          : balanceRef.current;
        const savedTx = saveStaticTransaction(
          { ...enrichedTx, status: autoCredited ? 'completed' : 'pending' },
          nextBal
        );
        if (autoCredited) {
          balanceRef.current = nextBal;
          setBalance(nextBal);
        }
        serverPlayerTxsRef.current = [
          savedTx,
          ...serverPlayerTxsRef.current.filter((t) => t.id !== savedTx.id),
        ];
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
        if (useFirestore) {
          void createFirestoreDeposit({
            uid: user.id,
            userName: user.fullName,
            userPhone: user.phone,
            tx: savedTx,
          }).catch(() => {});
        }
        if (isAdminAuthRef.current) {
          void fetchAdminState();
        }
        showToast(
          autoCredited
            ? `Rs ${amount.toLocaleString()} auto-credited successfully!`
            : 'Deposit submitted! Balance will be credited upon admin approval.'
        );
        return { ok: true, tx: savedTx };
      }

      if (res.status === 409) {
        const msg = 'This TRX ID has already been used!';
        showToast(msg);
        return { ok: false, error: msg };
      }

      const errData = parsedBody || {};
      if (useFirestore && res.status >= 500) {
        const fsTx = await createFirestoreDeposit({
          uid: user.id,
          userName: user.fullName,
          userPhone: user.phone,
          tx: enrichedTx,
        });
        fsPlayerTxsRef.current = [
          fsTx,
          ...fsPlayerTxsRef.current.filter((t) => t.id !== fsTx.id),
        ];
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
        showToast('Deposit submitted! Balance will be credited upon admin approval.');
        return { ok: true, tx: fsTx };
      }
      const errMsg = errData?.error || 'Could not submit deposit. Please try again.';
      showToast(errMsg);
      return { ok: false, error: errMsg };
    } catch {
      if (useFirestore) {
        try {
          const fsTx = await createFirestoreDeposit({
            uid: user.id,
            userName: user.fullName,
            userPhone: user.phone,
            tx: enrichedTx,
          });
          fsPlayerTxsRef.current = [
            fsTx,
            ...fsPlayerTxsRef.current.filter((t) => t.id !== fsTx.id),
          ];
          setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
          showToast('Deposit submitted! Balance will be credited upon admin approval.');
          return { ok: true, tx: fsTx };
        } catch {
          // fall through
        }
      }
      const msg = 'Could not connect to server. Please check your internet and try again.';
      showToast(msg);
      return { ok: false, error: msg };
    }
  };

  // Admin Approval for Deposit
  const handleApproveDeposit = async (txId: string) => {
    const targetTx =
      adminTransactions.find((t) => t.id === txId) ||
      transactions.find((t) => t.id === txId);
    const targetUser = targetTx?.userId
      ? adminUsers.find((u) => u.id === targetTx.userId)
      : undefined;
    let serverHandled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}/approve`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
        applyAdminSnapshot(data);
        syncPlayerState(currentUserRef.current?.id);
        serverHandled = true;
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession() && targetTx) {
      await adminApproveTransactionFirestore(targetTx, targetUser).catch(() => {});
      serverHandled = true;
    }
    if (serverHandled) {
      showToast(language === 'ur' ? 'ڈپازٹ منظور ہو گیا اور بیلنس شامل ہو گیا!' : 'Deposit approved & credited!');
      return;
    }
    const { updatedTx, newBalance } = adminUpdateStaticTransactionStatus(txId, 'completed');
    const tx = updatedTx || transactions.find((t) => t.id === txId);
    if (tx) {
      if (tx.userId === currentUserRef.current?.id && typeof newBalance === 'number') {
        balanceRef.current = newBalance;
        setBalance(newBalance);
      } else if (!updatedTx && tx.status === 'pending') {
        const totalToCredit = tx.amount + (tx.bonusAmount || 0);
        const nextBal = Math.round((balanceRef.current + totalToCredit) * 100) / 100;
        balanceRef.current = nextBal;
        setBalance(nextBal);
      }
      setTransactions((prev) =>
        prev.map((t) => (t.id === txId ? { ...t, status: 'completed' as const } : t))
      );
      void fetchAdminState();
      showToast(language === 'ur' ? 'ڈپازٹ منظور ہو گیا اور بیلنس شامل ہو گیا!' : 'Deposit approved & credited!');
    }
  };

  // Admin Rejection for Deposit
  const handleRejectDeposit = async (txId: string) => {
    const targetTx =
      adminTransactions.find((t) => t.id === txId) ||
      transactions.find((t) => t.id === txId);
    const targetUser = targetTx?.userId
      ? adminUsers.find((u) => u.id === targetTx.userId)
      : undefined;
    let serverHandled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}/reject`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current }),
      });
      if (res.ok) {
        const data = await res.json();
        applyAdminSnapshot(data);
        syncPlayerState(currentUserRef.current?.id);
        serverHandled = true;
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession() && targetTx) {
      await adminRejectTransactionFirestore(targetTx, targetUser).catch(() => {});
      serverHandled = true;
    }
    if (serverHandled) {
      showToast(language === 'ur' ? 'ڈپازٹ درخواست مسترد کر دی گئی' : 'Deposit request rejected');
      return;
    }
    setTransactions((prev) =>
      prev.map((t) => (t.id === txId ? { ...t, status: 'rejected' as const } : t))
    );
  };

  // Withdraw Handler (Syncs globally to Server DB & Firestore with verified return status)
  const handleWithdrawSuccess = async (
    amount: number,
    tx: PaymentTransaction
  ): Promise<{ ok: boolean; error?: string; tx?: PaymentTransaction }> => {
    const user = currentUserRef.current;
    if (!user) {
      return { ok: false, error: 'Please sign in first before submitting a withdrawal.' };
    }

    const enrichedTx: PaymentTransaction = {
      ...tx,
      userId: user.id,
      userName: user.fullName,
      userPhone: user.phone,
    };

    const useFirestore = Boolean(isFirebaseVerifiedUser() && auth.currentUser?.uid === user.id);
    const preWithdrawBalance = balanceRef.current;
    playerSyncSeqRef.current += 1;
    const nextBal = Math.max(0, Math.round((preWithdrawBalance - amount) * 100) / 100);
    balanceRef.current = nextBal;
    setBalance(nextBal);

    try {
      const postWithdraw = () =>
        apiFetch(getApiUrl('/api/transactions/withdraw'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user.id,
            userPhone: user.phone,
            amount,
            method: tx.method,
            accountNumber: tx.accountNumber,
            accountTitle: tx.accountTitle,
          }),
        });

      let res = await postWithdraw();
      if (res.status >= 502 && res.status <= 504) {
        await new Promise((r) => setTimeout(r, 400));
        res = await postWithdraw();
      }
      if (res.status === 404) {
        const restored = await syncUserSessionWithServer(user, true);
        if (restored) {
          res = await postWithdraw();
        }
      }

      if (res.status === 403 || res.status === 410) {
        deletedUserIdsRef.current.add(user.id);
        const cp = normalizePhoneKey(user.phone);
        if (cp) deletedPhonesRef.current.add(cp);
        persistDeletedTombstones();
        purgeActiveSession(new Set([user.id]), cp ? new Set([cp]) : undefined);
        return { ok: false, error: 'Your account has been blocked or removed by Admin.' };
      }

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const parsedBody = ct.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && parsedBody && !isStaticMissingApiResponse(res, parsedBody)) {
        const data = parsedBody;
        playerSyncSeqRef.current += 1;
        if (data.balanceToken) {
          try {
            localStorage.setItem('muna_balance_token', String(data.balanceToken));
          } catch {
            // ignore
          }
        }
        const verifiedBalance = typeof data.balance === 'number' ? data.balance : nextBal;
        lastServerBalanceUpdatedAtRef.current =
          typeof data.balanceUpdatedAt === 'number' ? data.balanceUpdatedAt : Date.now();
        balanceRef.current = verifiedBalance;
        setBalance(verifiedBalance);

        const savedTx: PaymentTransaction = data.tx || enrichedTx;
        serverPlayerTxsRef.current = [
          savedTx,
          ...serverPlayerTxsRef.current.filter((t) => t.id !== savedTx.id),
        ];
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));

        if (useFirestore) {
          void createFirestoreWithdraw({
            uid: user.id,
            userName: user.fullName,
            userPhone: user.phone,
            tx: savedTx,
            nextBalance: verifiedBalance,
          }).catch(() => {});
        }
        if (isAdminAuthRef.current) {
          void fetchAdminState();
        }
        showToast(`Rs ${amount.toLocaleString()} withdrawal submitted for processing`);
        return { ok: true, tx: savedTx };
      }

      if (isStaticMissingApiResponse(res, parsedBody)) {
        const savedTx = saveStaticTransaction(
          { ...enrichedTx, status: 'pending' },
          nextBal
        );
        serverPlayerTxsRef.current = [
          savedTx,
          ...serverPlayerTxsRef.current.filter((t) => t.id !== savedTx.id),
        ];
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
        if (useFirestore) {
          void createFirestoreWithdraw({
            uid: user.id,
            userName: user.fullName,
            userPhone: user.phone,
            tx: savedTx,
            nextBalance: nextBal,
          }).catch(() => {});
        }
        if (isAdminAuthRef.current) {
          void fetchAdminState();
        }
        showToast(`Rs ${amount.toLocaleString()} withdrawal submitted for processing`);
        return { ok: true, tx: savedTx };
      }

      const errData = parsedBody || {};
      if (useFirestore && res.status >= 500) {
        const fsTx = await createFirestoreWithdraw({
          uid: user.id,
          userName: user.fullName,
          userPhone: user.phone,
          tx: enrichedTx,
          nextBalance: nextBal,
        });
        fsPlayerTxsRef.current = [
          fsTx,
          ...fsPlayerTxsRef.current.filter((t) => t.id !== fsTx.id),
        ];
        setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
        showToast(`Rs ${amount.toLocaleString()} withdrawal submitted for processing`);
        return { ok: true, tx: fsTx };
      }

      if (typeof errData.balance === 'number') {
        balanceRef.current = errData.balance;
        setBalance(errData.balance);
      } else {
        balanceRef.current = preWithdrawBalance;
        setBalance(preWithdrawBalance);
      }
      const msg =
        errData?.error === 'INSUFFICIENT_BALANCE'
          ? 'Insufficient balance on server'
          : errData?.message || errData?.error || 'Withdrawal failed. Please try again.';
      showToast(msg);
      return { ok: false, error: msg };
    } catch {
      if (useFirestore) {
        try {
          const fsTx = await createFirestoreWithdraw({
            uid: user.id,
            userName: user.fullName,
            userPhone: user.phone,
            tx: enrichedTx,
            nextBalance: nextBal,
          });
          fsPlayerTxsRef.current = [
            fsTx,
            ...fsPlayerTxsRef.current.filter((t) => t.id !== fsTx.id),
          ];
          setTransactions(mergeByIdPreferNonPending(serverPlayerTxsRef.current, fsPlayerTxsRef.current));
          showToast(`Rs ${amount.toLocaleString()} withdrawal submitted for processing`);
          return { ok: true, tx: fsTx };
        } catch {
          // fall through
        }
      }
      balanceRef.current = preWithdrawBalance;
      setBalance(preWithdrawBalance);
      const msg = 'Could not connect to server. Please try again.';
      showToast(msg);
      return { ok: false, error: msg };
    }
  };

  // Admin Approval for Withdraw
  const handleApproveWithdraw = async (txId: string) => {
    const targetTx =
      adminTransactions.find((t) => t.id === txId) ||
      transactions.find((t) => t.id === txId);
    const targetUser = targetTx?.userId
      ? adminUsers.find((u) => u.id === targetTx.userId)
      : undefined;
    let serverHandled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}/approve`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
        applyAdminSnapshot(data);
        syncPlayerState(currentUserRef.current?.id);
        serverHandled = true;
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession() && targetTx) {
      await adminApproveTransactionFirestore(targetTx, targetUser).catch(() => {});
      serverHandled = true;
    }
    if (serverHandled) {
      showToast(
        language === 'ur'
          ? 'وڈرا منظور ہو گیا اور ادائیگی مکمل ہو گئی!'
          : 'Withdrawal approved & payout marked completed!'
      );
      return;
    }
    adminUpdateStaticTransactionStatus(txId, 'completed');
    setTransactions((prev) =>
      prev.map((t) => (t.id === txId ? { ...t, status: 'completed' as const } : t))
    );
    void fetchAdminState();
    showToast(
      language === 'ur'
        ? 'وڈرا منظور ہو گیا اور ادائیگی مکمل ہو گئی!'
        : 'Withdrawal approved & payout marked completed!'
    );
  };

  // Admin Rejection for Withdraw (Refunds balance on server!)
  const handleRejectWithdraw = async (txId: string) => {
    const targetTx =
      adminTransactions.find((t) => t.id === txId) ||
      transactions.find((t) => t.id === txId);
    const targetUser = targetTx?.userId
      ? adminUsers.find((u) => u.id === targetTx.userId)
      : undefined;
    let serverHandled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}/reject`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
        applyAdminSnapshot(data);
        syncPlayerState(currentUserRef.current?.id);
        serverHandled = true;
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession() && targetTx) {
      await adminRejectTransactionFirestore(targetTx, targetUser).catch(() => {});
      serverHandled = true;
    }
    if (serverHandled) {
      showToast(
        language === 'ur'
          ? 'وڈرا مسترد! رقم واپس صارف کے بیلنس میں ڈال دی گئی'
          : 'Withdrawal rejected & refunded to player balance!'
      );
      return;
    }
    const { updatedTx, newBalance } = adminUpdateStaticTransactionStatus(txId, 'rejected');
    const tx = updatedTx || transactions.find((t) => t.id === txId);
    if (tx) {
      if (tx.userId === currentUserRef.current?.id && typeof newBalance === 'number') {
        balanceRef.current = newBalance;
        setBalance(newBalance);
      } else if (!updatedTx && tx.status === 'pending') {
        setBalance((prev) => prev + tx.amount);
      }
      setTransactions((prev) =>
        prev.map((t) => (t.id === txId ? { ...t, status: 'rejected' as const } : t))
      );
      void fetchAdminState();
      showToast(
        language === 'ur'
          ? 'وڈرا مسترد! رقم واپس صارف کے بیلنس میں ڈال دی گئی'
          : 'Withdrawal rejected & refunded to player balance!'
      );
    }
  };

  // Admin CRUD: Delete Deposit
  const handleDeleteDeposit = async (txId: string) => {
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}`), {
        method: 'DELETE',
        headers: { 'x-admin-pin': adminPinRef.current },
      });
      if (res.ok) {
        applyAdminSnapshot(await res.json());
        syncPlayerState(currentUserRef.current?.id);
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminDeleteTransactionFirestore(txId).catch(() => {});
    }
    serverPlayerTxsRef.current = serverPlayerTxsRef.current.filter((t) => t.id !== txId);
    fsPlayerTxsRef.current = fsPlayerTxsRef.current.filter((t) => t.id !== txId);
    setTransactions((prev) => prev.filter((t) => t.id !== txId));
    showToast(language === 'ur' ? 'ڈپازٹ ریکارڈ ڈیلیٹ کر دیا گیا!' : 'Deposit record deleted!');
  };

  // Admin CRUD: Edit Deposit
  const handleEditDeposit = async (txId: string, updated: Partial<PaymentTransaction>) => {
    let handled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, updated }),
      });
      if (res.ok) {
        const data = await res.json();
        applyAdminSnapshot(data);
        syncPlayerState(currentUserRef.current?.id);
        handled = true;
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminEditTransactionFirestore(txId, updated).catch(() => {});
      handled = true;
    }
    if (handled) {
      showToast(language === 'ur' ? 'ڈپازٹ ریکارڈ کامیابی سے اپ ڈیٹ ہو گیا!' : 'Deposit record updated!');
      return;
    }
    setTransactions((prev) =>
      prev.map((t) => (t.id === txId ? { ...t, ...updated } : t))
    );
  };

  // Admin CRUD: Create New Deposit
  const handleAddDeposit = async (data: {
    userId?: string;
    amount: number;
    accountNumber: string;
    accountTitle: string;
    method: 'easypaisa' | 'jazzcash';
    trxId: string;
    status: 'completed' | 'pending';
    creditNow: boolean;
  }) => {
    try {
      const res = await apiFetch(getApiUrl('/api/admin/transactions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: adminPinRef.current,
          type: 'deposit',
          userId: data.userId || currentUser?.id,
          amount: data.amount,
          accountNumber: data.accountNumber,
          accountTitle: data.accountTitle,
          method: data.method,
          trxId: data.trxId,
          status: data.status,
          applyBalance: data.creditNow || data.status === 'completed',
        }),
      });
      if (res.ok) {
        const resData = await res.json();
        applyAdminSnapshot(resData);
        syncPlayerState(currentUserRef.current?.id);
        showToast(
          language === 'ur'
            ? `نیا ڈپازٹ Rs ${data.amount.toLocaleString()} کامیابی سے بن گیا!`
            : `New deposit of Rs ${data.amount.toLocaleString()} created!`
        );
        return;
      }
    } catch {
      // ignore
    }
  };

  // Admin CRUD: Delete Withdrawal
  const handleDeleteWithdraw = async (txId: string) => {
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}`), {
        method: 'DELETE',
        headers: { 'x-admin-pin': adminPinRef.current },
      });
      if (res.ok) {
        applyAdminSnapshot(await res.json());
        syncPlayerState(currentUserRef.current?.id);
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminDeleteTransactionFirestore(txId).catch(() => {});
    }
    serverPlayerTxsRef.current = serverPlayerTxsRef.current.filter((t) => t.id !== txId);
    fsPlayerTxsRef.current = fsPlayerTxsRef.current.filter((t) => t.id !== txId);
    setTransactions((prev) => prev.filter((t) => t.id !== txId));
    showToast(language === 'ur' ? 'وڈرا ریکارڈ ڈیلیٹ کر دیا گیا!' : 'Withdrawal record deleted!');
  };

  // Admin CRUD: Edit Withdrawal
  const handleEditWithdraw = async (txId: string, updated: Partial<PaymentTransaction>) => {
    let handled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/transactions/${encodeURIComponent(txId)}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, updated }),
      });
      if (res.ok) {
        const data = await res.json();
        applyAdminSnapshot(data);
        syncPlayerState(currentUserRef.current?.id);
        handled = true;
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminEditTransactionFirestore(txId, updated).catch(() => {});
      handled = true;
    }
    if (handled) {
      showToast(language === 'ur' ? 'وڈرا ریکارڈ کامیابی سے اپ ڈیٹ ہو گیا!' : 'Withdrawal record updated!');
      return;
    }
  };

  // Admin CRUD: Create New Withdrawal
  const handleAddWithdraw = async (data: {
    userId?: string;
    amount: number;
    accountNumber: string;
    accountTitle: string;
    method: 'easypaisa' | 'jazzcash';
    trxId: string;
    status: 'completed' | 'pending' | 'rejected';
    deductNow: boolean;
  }) => {
    try {
      const res = await apiFetch(getApiUrl('/api/admin/transactions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: adminPinRef.current,
          type: 'withdraw',
          userId: data.userId || currentUser?.id,
          amount: data.amount,
          accountNumber: data.accountNumber,
          accountTitle: data.accountTitle,
          method: data.method,
          trxId: data.trxId,
          status: data.status,
          applyBalance: data.deductNow,
        }),
      });
      if (res.ok) {
        const resData = await res.json();
        applyAdminSnapshot(resData);
        syncPlayerState(currentUserRef.current?.id);
        showToast(
          language === 'ur'
            ? `نیا وڈرا Rs ${data.amount.toLocaleString()} کامیابی سے بن گیا!`
            : `New withdrawal of Rs ${data.amount.toLocaleString()} created!`
        );
      }
    } catch {
      // ignore
    }
  };

  const handleUpdateUserBalanceOnServer = async (
    userId: string,
    action: 'set' | 'add' | 'deduct' | 'reset',
    amount: number
  ) => {
    const targetUser = adminUsers.find((u) => u.id === userId);
    let serverHandled = false;
    try {
      const res = await apiFetch(getApiUrl(`/api/admin/users/${encodeURIComponent(userId)}/balance`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, action, amount }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
        applyAdminSnapshot(data);
        if (currentUserRef.current?.id === userId && data.user) {
          lastServerBalanceUpdatedAtRef.current =
            typeof data.user.balanceUpdatedAt === 'number'
              ? data.user.balanceUpdatedAt
              : Date.now();
          balanceRef.current = data.user.balance;
          setBalance(data.user.balance);
        }
        serverHandled = true;
      }
    } catch {
      // ignore
    }
    if (!serverHandled) {
      const nextBal = adminMutateStaticUserBalance(userId, action, amount);
      if (nextBal !== null && currentUserRef.current?.id === userId) {
        balanceRef.current = nextBal;
        setBalance(nextBal);
      }
      void fetchAdminState();
    }
    if (isFirebaseAdminSession()) {
      void adminUpdateUserBalanceFirestore(userId, action, amount, targetUser).catch(() => {});
    }
  };

  const handleDeleteUserOnServer = async (userId: string) => {
    const matched =
      serverAdminUsersRef.current.find((u) => u.id === userId) ||
      fsAdminUsersRef.current.find((u) => u.id === userId) ||
      adminUsers.find((u) => u.id === userId);
    const phoneKey = matched?.phone ? normalizePhoneKey(matched.phone) : '';

    deletedUserIdsRef.current.add(userId);
    if (phoneKey) deletedPhonesRef.current.add(phoneKey);
    persistDeletedTombstones();

    adminDeleteStaticUser(userId, matched?.phone);
    serverAdminUsersRef.current = serverAdminUsersRef.current.filter((u) => u.id !== userId);
    fsAdminUsersRef.current = fsAdminUsersRef.current.filter((u) => u.id !== userId);
    recomputeMergedAdminUsers();
    purgeActiveSession(new Set([userId]), phoneKey ? new Set([phoneKey]) : undefined);

    try {
      const res = await apiFetch(getApiUrl(`/api/admin/users/${encodeURIComponent(userId)}`), {
        method: 'DELETE',
        headers: { 'x-admin-pin': adminPinRef.current },
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
        applyAdminSnapshot(data);
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminDeleteUserFirestore(userId).catch(() => {});
    }
  };

  const handleUnblockPhoneOnServer = async (phone: string) => {
    const cp = normalizePhoneKey(phone);
    if (cp) {
      deletedPhonesRef.current.delete(cp);
      persistDeletedTombstones();
    }
    adminUnblockStaticPhone(phone);
    setBlockedPhones((prev) => prev.filter((p) => normalizePhoneKey(p) !== cp));
    try {
      const res = await apiFetch(getApiUrl('/api/admin/unblock-phone'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, phone }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      if (res.ok && data && !isStaticMissingApiResponse(res, data)) {
        applyAdminSnapshot(data);
      }
    } catch {
      // ignore
    }
  };

  // Admin CRUD: Reset / Delete Balance
  const handleResetBalance = () => {
    if (currentUser) {
      handleUpdateUserBalanceOnServer(currentUser.id, 'reset', 0);
    } else {
      setBalance(0);
    }
    showToast(language === 'ur' ? 'بیلنس ری سیٹ ہو کر 0 PKR ہو گیا!' : 'Balance reset to 0 PKR!');
  };

  // Admin CRUD: Clear All Deposits
  const handleClearAllDeposits = async () => {
    try {
      const res = await apiFetch(getApiUrl('/api/admin/transactions/clear'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, type: 'deposit' }),
      });
      if (res.ok) applyAdminSnapshot(await res.json());
    } catch {
      // ignore
    }
    setTransactions((prev) => prev.filter((t) => t.type !== 'deposit'));
    showToast(language === 'ur' ? 'تمام ڈپازٹ ریکارڈز ڈیلیٹ ہو گئے!' : 'All deposits cleared!');
  };

  // Admin CRUD: Clear All Withdrawals
  const handleClearAllWithdrawals = async () => {
    try {
      const res = await apiFetch(getApiUrl('/api/admin/transactions/clear'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, type: 'withdraw' }),
      });
      if (res.ok) applyAdminSnapshot(await res.json());
    } catch {
      // ignore
    }
    setTransactions((prev) => prev.filter((t) => t.type !== 'withdraw'));
    showToast(language === 'ur' ? 'تمام وڈرا ریکارڈز ڈیلیٹ ہو گئے!' : 'All withdrawals cleared!');
  };

  // Admin CRUD: Delete All User Data
  const handleClearAllUserData = async () => {
    for (const u of [...serverAdminUsersRef.current, ...adminUsers]) {
      deletedUserIdsRef.current.add(u.id);
      const cp = normalizePhoneKey(u.phone);
      if (cp) deletedPhonesRef.current.add(cp);
    }
    persistDeletedTombstones();
    serverAdminUsersRef.current = [];
    setAdminUsers([]);
    setAdminTransactions([]);
    setAdminBets([]);

    try {
      const res = await apiFetch(getApiUrl('/api/admin/reset-all'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current }),
      });
      if (res.ok) applyAdminSnapshot(await res.json());
    } catch {
      // ignore
    }
    setBalance(0);
    setUserBets([]);
    setTransactions([]);
    setCurrentUser(null);
    try {
      localStorage.removeItem('aloye_wingo_balance');
      localStorage.removeItem('aloye_wingo_bets');
      localStorage.removeItem('aloye_wingo_transactions');
      localStorage.removeItem('muna_current_user');
      localStorage.removeItem('muna_session_token');
      localStorage.removeItem('muna_balance_token');
      localStorage.removeItem('muna_registered_users');
      localStorage.removeItem('muna_user_balances');
    } catch {
      // ignore
    }
    showToast(language === 'ur' ? 'تمام ڈیٹا، بیلنس اور ہسٹری مکمل ڈیلیٹ ہو گئی!' : 'All users and records reset!');
  };

  // Admin History Controls
  const handleDeleteHistoryItem = async (mode: GameTimeOption, period: string) => {
    try {
      const res = await apiFetch(getApiUrl('/api/admin/history/delete'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, mode, period }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.historyByMode) setHistoryByMode(data.historyByMode);
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminDeleteDrawFirestore(mode, period).catch(() => {});
    }
    showToast('Record deleted');
  };

  const handleInjectHistoryItem = async (mode: GameTimeOption, item: DrawResult) => {
    try {
      const res = await apiFetch(getApiUrl('/api/admin/history/inject'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: adminPinRef.current, mode, item }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.historyByMode) setHistoryByMode(data.historyByMode);
      }
    } catch {
      // ignore
    }
    if (isFirebaseAdminSession()) {
      void adminPublishDrawFirestore(mode, item).catch(() => {});
    }
    showToast('Draw injected');
  };

  const isLocked = secondsRemaining <= 5;

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col items-center text-slate-800 antialiased selection:bg-red-500 selection:text-white">
      {/* Persistent Top Game / Admin Panel Switcher Bar (AI Studio Style) */}
      {isAdminAuthenticated && (
        <WordPressAdminBar
          isAdmin={isAdminAuthenticated}
          isAdminOpen={isAdminOpen}
          onOpenGame={() => setIsAdminOpen(false)}
          onOpenDashboard={() => setIsAdminOpen(true)}
          pendingDepositsCount={
            adminSummary?.pendingDepositsCount ??
            (adminTransactions.length > 0 ? adminTransactions : transactions).filter(
              (t) => t.type === 'deposit' && t.status === 'pending'
            ).length
          }
          pendingWithdrawsCount={
            adminSummary?.pendingWithdrawsCount ??
            (adminTransactions.length > 0 ? adminTransactions : transactions).filter(
              (t) => t.type === 'withdraw' && t.status === 'pending'
            ).length
          }
          balance={balance}
          forcedNumber={forcedNumbers[gameTime]}
          forcedOutcome={forcedOutcomes[gameTime]}
          onLogout={() => {
            setIsAdminOpen(false);
            setIsAdminAuthenticated(false);
            try {
              localStorage.removeItem('muna_admin_logged_in');
            } catch {
              // ignore
            }
            showToast(language === 'ur' ? 'ایڈمن سیشن لاک ہو گیا' : 'Admin Session Locked');
          }}
          language={language}
        />
      )}

      {/* Main View: AuthScreen after loading if not signed in, or Live Game once signed in */}
      {!currentUser ? (
        <AuthScreen
          onAuthSuccess={(user, isNewSignup, serverPayload) => {
            if (serverPayload) {
              if (typeof serverPayload.serverTime === 'number') {
                setServerTimeOffset(serverPayload.serverTime, serverPayload.rttMs);
              }
              if (serverPayload.commitHashes) {
                setCommitHashes((prev) => ({ ...prev, ...serverPayload.commitHashes }));
              }
              const bal =
                typeof serverPayload.balance === 'number'
                  ? serverPayload.balance
                  : isNewSignup
                  ? 10
                  : 0;
              lastServerBalanceUpdatedAtRef.current =
                typeof serverPayload.balanceUpdatedAt === 'number'
                  ? serverPayload.balanceUpdatedAt
                  : Date.now();
              balanceRef.current = bal;
              setBalance(bal);
              if (Array.isArray(serverPayload.transactions)) {
                setTransactions(serverPayload.transactions);
              }
              if (Array.isArray(serverPayload.bets)) {
                const mergedBets = mergeUserBets(userBetsRef.current, serverPayload.bets);
                userBetsRef.current = mergedBets;
                setUserBets(mergedBets);
              }
              if (serverPayload.historyByMode) {
                const mergedHist = mergeHistoryByMode(historyByModeRef.current, serverPayload.historyByMode, true);
                historyByModeRef.current = mergedHist;
                setHistoryByMode(mergedHist);
              }
              if (typeof serverPayload.referralEarnings === 'number') {
                setReferralEarnings(serverPayload.referralEarnings);
              }
              if (typeof serverPayload.invitedCount === 'number') {
                setInvitedCount(serverPayload.invitedCount);
              }
              if (serverPayload.sessionToken) {
                try {
                  localStorage.setItem('muna_session_token', String(serverPayload.sessionToken));
                } catch {
                  // ignore
                }
              }
              if ((serverPayload as { balanceToken?: string }).balanceToken) {
                try {
                  localStorage.setItem(
                    'muna_balance_token',
                    String((serverPayload as { balanceToken?: string }).balanceToken)
                  );
                } catch {
                  // ignore
                }
              }
              if (typeof serverPayload.sessionPassword === 'string') {
                setSessionPassword(serverPayload.sessionPassword);
              }
            } else if (isNewSignup) {
              balanceRef.current = 10;
              setBalance(10);
            }

            staticBalanceHydratedRef.current = true;
            deletedUserIdsRef.current.delete(user.id);
            const cp = normalizePhoneKey(user.phone);
            if (cp) deletedPhonesRef.current.delete(cp);
            persistDeletedTombstones();
            currentUserRef.current = user;
            setCurrentUser(user);
            if (isNewSignup) {
              showToast(
                language === 'ur'
                  ? `خوش آمدید ${user.fullName}! نیا اکاؤنٹ بن گیا اور Rs 10 سائن اپ بونس شامل ہو گیا`
                  : `Welcome ${user.fullName}! Rs 10 Sign-Up Bonus credited`
              );
            } else {
              showToast(
                language === 'ur'
                  ? `خوش آمدید ${user.fullName}! گیم میں داخل ہو گئے`
                  : `Welcome ${user.fullName}! Signed in successfully`
              );
            }
          }}
          language={language}
          theme={theme}
          onOpenAdmin={() => setIsAdminOpen(true)}
        />
      ) : (
        <div className="w-full max-w-md bg-white min-h-screen shadow-2xl relative flex flex-col pb-12">
          {/* Header with requested Deposit and Withdraw buttons right on top */}
          <Header
            balance={balance}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === 'blue' ? 'green' : 'blue'))}
            onOpenDeposit={() => {
              setDepositInitialTab('form');
              setIsDepositOpen(true);
            }}
            onOpenDepositHistory={() => {
              setDepositInitialTab('history');
              setIsDepositOpen(true);
            }}
            onOpenWithdraw={() => {
              setWithdrawInitialTab('form');
              setIsWithdrawOpen(true);
            }}
            onOpenWithdrawHistory={() => {
              setWithdrawInitialTab('history');
              setIsWithdrawOpen(true);
            }}
            pendingDepositCount={transactions.filter((t) => t.type === 'deposit' && t.status === 'pending').length}
            pendingWithdrawCount={transactions.filter((t) => t.type === 'withdraw' && t.status === 'pending').length}
            onOpenRules={() => setIsRulesOpen(true)}
            onOpenInvite={() => setIsInviteOpen(true)}
            onOpenAdmin={() => setIsAdminOpen(true)}
            onRefreshBalance={() => {
              syncPlayerState(currentUser.id);
              showToast(language === 'ur' ? 'بیلنس اپ ڈیٹ ہو گیا' : 'Balance Refreshed');
            }}
            language={language}
            muted={muted}
            onToggleMute={() => {
              const next = soundManager.toggleMute();
              setMuted(next);
            }}
            musicEnabled={musicEnabled}
            onToggleMusic={() => {
              const next = soundManager.toggleMusic();
              setMusicEnabled(next);
            }}
            onOpenProfile={() => setIsProfileOpen(true)}
            onLogout={() => {
              try {
                localStorage.removeItem('muna_session_token');
                localStorage.removeItem('muna_balance_token');
              } catch {
                // ignore
              }
              setSessionPassword('');
              setCurrentUser(null);
              void signOut(auth).catch(() => {});
              showToast(language === 'ur' ? 'اکاؤنٹ لاگ آؤٹ ہو گیا' : 'Signed out successfully');
            }}
          />

          {/* VIP Player Profile & Progression Strip */}
          {(() => {
            const liveXp = resolveUserVipXp(currentUser, userBets);
            const vip = getVipProgress(liveXp);
            const badgeLevel = resolveEquippedBadgeLevel(currentUser, vip.currentTier.level);
            return (
              <button
                type="button"
                onClick={() => {
                  soundManager.playClick();
                  setIsVipOpen(true);
                }}
                className="w-full bg-slate-900 hover:bg-slate-800/95 text-white px-3.5 py-2 flex items-center justify-between gap-2.5 border-b border-slate-800 shrink-0 transition-colors cursor-pointer text-left min-h-[48px]"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <VipBadge level={badgeLevel} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-bold leading-tight">
                      <span className="truncate">{currentUser.fullName}</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-amber-300 shrink-0">
                        VIP {vip.currentTier.level}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 max-w-[110px] h-1.5 bg-slate-700 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-400 rounded-full transition-all duration-300"
                          style={{ width: `${vip.progressPercent}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-slate-300 font-mono tabular-nums truncate">
                        {vip.xp.toLocaleString()} XP
                        {vip.nextTier ? ` / ${vip.nextTier.minXp.toLocaleString()}` : ' MAX'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  <div className="text-[10px] text-emerald-400 font-bold">
                    {language === 'ur' ? 'حد:' : 'Max:'} Rs {vip.currentTier.maxWithdraw.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-amber-300 font-semibold">
                    {language === 'ur' ? 'VIP تفصیلات ›' : 'VIP Badges ›'}
                  </div>
                </div>
              </button>
            );
          })()}

          {/* Scrollable Main Content */}
          <main className="flex-1 overflow-y-auto relative pb-6">
            {/* Upper Ticket Card (How to play, 5 recent balls, Time remaining, countdown flip cards) */}
            <TicketCard
              currentPeriod={currentPeriod}
              secondsRemaining={secondsRemaining}
              recentResults={gameHistory}
              onOpenRules={() => setIsRulesOpen(true)}
              gameTime={gameTime}
              onChangeGameTime={(time) => {
                setGameTime(time);
                const now = getServerNow();
                const rem = getSecondsRemainingForMode(time, now);
                const per = getPeriodForMode(time, now);
                lastRenderedSecondRef.current = rem;
                lastRenderedPeriodRef.current = per;
                setSecondsRemaining(rem);
                setCurrentPeriod(per);
                lastPeriodPerModeRef.current[time] = per;
                lastPlayedSecondRef.current = rem <= 5 ? rem : -1;
              }}
              commitHash={commitHashes[gameTime]}
              language={language}
              theme={theme}
            />

            {/* Betting Board Section with relative container for lock overlay */}
            <div className="relative mt-2">
              <BettingBoard
                onSelectBet={handleSelectBet}
                selectedMultiplier={selectedMultiplier}
                onSelectMultiplier={(mult) => setSelectedMultiplier(mult)}
                isLocked={isLocked}
                language={language}
                theme={theme}
              />

              {/* Locked Countdown Overlay during last 5 seconds */}
              <CountdownOverlay
                secondsRemaining={secondsRemaining}
                currentPeriod={currentPeriod}
                language={language}
                theme={theme}
              />
            </div>

            {/* History Section: Game history, Chart, My history */}
            <HistorySection
              gameHistory={gameHistory}
              userBets={userBets}
              language={language}
              theme={theme}
            />
          </main>

          {/* Betting Drawer Modal */}
          <BetModal
            isOpen={isBetModalOpen}
            onClose={() => setIsBetModalOpen(false)}
            category={activeCategory}
            selection={activeSelection}
            userBalance={balance}
            initialMultiplier={selectedMultiplier}
            isLocked={secondsRemaining <= 5}
            commitHash={commitHashes[gameTime]}
            onConfirmBet={handleConfirmBet}
            onOpenDeposit={() => {
              setIsBetModalOpen(false);
              setDepositInitialTab('form');
              setIsDepositOpen(true);
            }}
            language={language}
          />

          {/* EasyPaisa & JazzCash Deposit Modal */}
          <DepositModal
            isOpen={isDepositOpen}
            onClose={() => setIsDepositOpen(false)}
            onDepositSuccess={handleDepositSuccess}
            existingTrxIds={transactions
              .filter((t) => t.type === 'deposit' && t.trxId)
              .map((t) => t.trxId as string)}
            transactions={transactions}
            initialTab={depositInitialTab}
            language={language}
            theme={theme}
          />

          {/* EasyPaisa & JazzCash Withdrawal Modal */}
          <WithdrawModal
            isOpen={isWithdrawOpen}
            onClose={() => setIsWithdrawOpen(false)}
            userBalance={balance}
            vipXp={resolveUserVipXp(currentUser, userBets)}
            onOpenVip={() => {
              setIsWithdrawOpen(false);
              setIsVipOpen(true);
            }}
            onWithdrawSuccess={handleWithdrawSuccess}
            transactions={transactions}
            initialTab={withdrawInitialTab}
            language={language}
            theme={theme}
          />

          {/* Winning / Loss Result Announcement Modal (جیت / ہار) */}
          <WinModal
            isOpen={isWinModalOpen}
            onClose={() => setIsWinModalOpen(false)}
            result={latestRoundSummary.result}
            roundBets={latestRoundSummary.roundBets}
            totalReturn={latestRoundSummary.totalReturn}
            totalProfit={latestRoundSummary.totalProfit}
            totalBetAmount={latestRoundSummary.totalBetAmount}
            isWinner={latestRoundSummary.isWinner}
            hasBet={latestRoundSummary.hasBet}
            gameTime={gameTime}
            language={language}
          />

          {/* Rules & How to play Modal */}
          <RulesModal
            isOpen={isRulesOpen}
            onClose={() => setIsRulesOpen(false)}
            language={language}
            theme={theme}
          />

          {/* Invite Friends & Share Modal */}
          <InviteModal
            isOpen={isInviteOpen}
            onClose={() => setIsInviteOpen(false)}
            language={language}
            theme={theme}
            referralCode={currentUser.phone || currentUser.id}
            earnedCommission={referralEarnings}
            invitedCount={invitedCount}
          />

          {/* VIP Progression & Profile Badges Modal */}
          {(() => {
            const liveXp = resolveUserVipXp(currentUser, userBets);
            const vip = getVipProgress(liveXp);
            const badgeLevel = resolveEquippedBadgeLevel(currentUser, vip.currentTier.level);
            return (
              <VipModal
                isOpen={isVipOpen}
                onClose={() => setIsVipOpen(false)}
                user={currentUser}
                vipXp={liveXp}
                equippedBadgeLevel={badgeLevel}
                onEquipBadge={async (level) => {
                  const prevUser = currentUser;
                  const updatedLocal: RegisteredUser = {
                    ...currentUser,
                    equippedBadgeLevel: level,
                  };
                  currentUserRef.current = updatedLocal;
                  setCurrentUser(updatedLocal);
                  showToast(
                    language === 'ur'
                      ? `VIP ${level} پروفائل بیج لگ گیا!`
                      : `VIP ${level} profile badge equipped!`
                  );
                  try {
                    const res = await apiFetch(getApiUrl('/api/player/vip-badge'), {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ userId: prevUser.id, badgeLevel: level }),
                    });
                    if (res.ok) {
                      const d = await res.json();
                      if (d.balanceToken) {
                        localStorage.setItem('muna_balance_token', String(d.balanceToken));
                      }
                      if (d.user) {
                        currentUserRef.current = d.user;
                        setCurrentUser(d.user);
                      }
                    }
                  } catch {
                    // local state already updated optimistically
                  }
                }}
                onOpenWithdraw={() => {
                  setWithdrawInitialTab('form');
                  setIsWithdrawOpen(true);
                }}
                language={language}
                theme={theme}
              />
            );
          })()}

          {/* User Profile & Sign-Up Details Modal */}
          <ProfileModal
            isOpen={isProfileOpen}
            onClose={() => setIsProfileOpen(false)}
            user={currentUser}
            balance={balance}
            vipXp={resolveUserVipXp(currentUser, userBets)}
            sessionPassword={sessionPassword}
            onProfileUpdated={(updatedUser, updatedPass) => {
              currentUserRef.current = updatedUser;
              setCurrentUser(updatedUser);
              if (updatedPass) {
                setSessionPassword(updatedPass);
              }
              showToast(
                language === 'ur'
                  ? 'پروفائل کامیابی سے اپ ڈیٹ ہو گئی!'
                  : 'Profile updated successfully!'
              );
            }}
            onOpenVip={() => setIsVipOpen(true)}
            onLogout={() => {
              try {
                localStorage.removeItem('muna_session_token');
                localStorage.removeItem('muna_balance_token');
              } catch {
                // ignore
              }
              setSessionPassword('');
              setCurrentUser(null);
              void signOut(auth).catch(() => {});
              showToast(language === 'ur' ? 'اکاؤنٹ لاگ آؤٹ ہو گیا' : 'Signed out successfully');
            }}
            language={language}
            theme={theme}
          />
        </div>
      )}

      {/* Toast Notification (Global across Auth & Game) */}
      {toastMessage && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-slate-900/90 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg border border-slate-700 animate-in fade-in slide-in-from-top duration-200">
          {toastMessage}
        </div>
      )}

      {/* Master Admin Control Panel (Secret Access via 5-Tap on Logo on Auth or Header) */}
      <AdminPanel
        isOpen={isAdminOpen}
        onClose={() => setIsAdminOpen(false)}
        forcedNumbers={forcedNumbers}
        forcedOutcomes={forcedOutcomes}
        onSetForcedOutcome={async (mode, spec) => {
          const targetPeriod = spec?.targetPeriod || getPeriodForMode(mode, getServerNow());
          const targetSpec = spec ? { ...spec, targetPeriod } : null;

          // 0ms Instant Optimistic UI Feedback before any network/cloud calls
          lastLocalForceAtRef.current[mode] = Date.now();
          if (!targetSpec) {
            forceTokensRef.current = { ...forceTokensRef.current, [mode]: null };
          }
          const optOutcomes = { ...forcedOutcomesRef.current, [mode]: targetSpec };
          const optNums = {
            ...forcedNumbersRef.current,
            [mode]:
              targetSpec?.kind === 'number' && typeof targetSpec.number === 'number'
                ? targetSpec.number
                : null,
          };
          applyServerForcedMaps(optOutcomes, optNums, true, forceTokensRef.current);

          if (targetSpec) {
            const desc =
              targetSpec.kind === 'number'
                ? `نمبر [${targetSpec.number}]`
                : targetSpec.kind === 'bigSmall'
                ? `${targetSpec.bigSmall?.toUpperCase()} (${targetSpec.bigSmall === 'Big' ? '5-9' : '0-4'})`
                : `${targetSpec.color?.toUpperCase()}`;
            showToast(
              language === 'ur'
                ? `ایڈمن رزلٹ فکس ہو گیا: اب ${desc} آئے گا!`
                : `Admin Outcome Locked: ${desc}!`
            );
          } else {
            showToast(
              language === 'ur'
                ? 'نتیجہ Auto Strategy پر ری سیٹ ہو گیا'
                : 'Reset to Auto Strategy'
            );
          }

          let fsSynced = false;
          if (isFirebaseAdminSession()) {
            fsSynced = true;
            void adminSetGameModeFirestore({ mode, spec: targetSpec, winRatePercent }).catch(() => {});
          }

          try {
            let activePin = adminPinRef.current || '786';
            let res = await apiFetch(getApiUrl('/api/admin/force-outcome'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                pin: activePin,
                mode,
                spec: targetSpec,
                targetPeriod,
              }),
            });
            if (res.status === 401 && activePin !== '786') {
              res = await apiFetch(getApiUrl('/api/admin/force-outcome'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  pin: '786',
                  mode,
                  spec: targetSpec,
                  targetPeriod,
                }),
              });
              if (res.ok) {
                activePin = '786';
                adminPinRef.current = '786';
                setAdminPin('786');
                try {
                  localStorage.setItem('muna_admin_master_pin', '786');
                } catch {
                  // ignore
                }
              }
            }
            if (res.ok) {
              const data = await res.json();
              if (typeof data.serverTime === 'number') setServerTimeOffset(data.serverTime);
              applyServerForcedMaps(data.forcedOutcomes, data.forcedNumbers, true, data.forceTokens);
              return true;
            } else if (res.status === 401) {
              isAdminAuthRef.current = false;
              setIsAdminAuthenticated(false);
              try {
                localStorage.removeItem('muna_admin_logged_in');
              } catch {
                // ignore
              }
              showToast(
                language === 'ur'
                  ? 'ایڈمن پن دوبارہ درج کریں'
                  : 'Admin session expired, please enter PIN again'
              );
              return false;
            }
          } catch {
            // network/static host fallback
          }
          return fsSynced;
        }}
        onSetForcedNumber={async (mode, num, targetPeriod) => {
          const resolvedPeriod = targetPeriod || getPeriodForMode(mode, getServerNow());
          const spec: ForcedOutcomeSpec | null =
            num === null
              ? null
              : { kind: 'number', number: num, targetPeriod: resolvedPeriod };

          lastLocalForceAtRef.current[mode] = Date.now();
          if (num === null) {
            forceTokensRef.current = { ...forceTokensRef.current, [mode]: null };
          }
          applyServerForcedMaps(
            { ...forcedOutcomesRef.current, [mode]: spec },
            { ...forcedNumbersRef.current, [mode]: num },
            true,
            forceTokensRef.current
          );

          if (num !== null) {
            showToast(
              language === 'ur'
                ? `ایڈمن رزلٹ فکس ہو گیا: اگلا نمبر [${num}] آئے گا!`
                : `Admin Outcome Locked: Next result will be [${num}]!`
            );
          }

          if (isFirebaseAdminSession()) {
            void adminSetGameModeFirestore({ mode, spec, winRatePercent }).catch(() => {});
          }
          try {
            let activePin = adminPinRef.current || '786';
            let res = await apiFetch(getApiUrl('/api/admin/force-outcome'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                pin: activePin,
                mode,
                spec,
                targetPeriod: resolvedPeriod,
              }),
            });
            if (res.status === 401 && activePin !== '786') {
              res = await apiFetch(getApiUrl('/api/admin/force-outcome'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  pin: '786',
                  mode,
                  spec,
                  targetPeriod: resolvedPeriod,
                }),
              });
              if (res.ok) {
                activePin = '786';
                adminPinRef.current = '786';
                setAdminPin('786');
                try {
                  localStorage.setItem('muna_admin_master_pin', '786');
                } catch {
                  // ignore
                }
              }
            }
            if (res.ok) {
              const data = await res.json();
              if (typeof data.serverTime === 'number') setServerTimeOffset(data.serverTime);
              applyServerForcedMaps(data.forcedOutcomes, data.forcedNumbers, true, data.forceTokens);
            }
          } catch {
            // ignore
          }
        }}
        currentPeriods={{
          30: getPeriodForMode(30, getServerNow()),
          60: getPeriodForMode(60, getServerNow()),
          180: getPeriodForMode(180, getServerNow()),
          300: getPeriodForMode(300, getServerNow())
        }}
        activeMode={gameTime}
        adminUsers={adminUsers}
        blockedPhones={blockedPhones}
        adminSummary={adminSummary}
        adminNotifications={adminNotifications}
        emailConfig={emailConfig}
        winRatePercent={winRatePercent}
        winStats={winStats}
        lastSyncedAt={lastAdminSyncedAt}
        onUpdateWinRatio={async (pct: number) => {
          let fsSynced = false;
          if (isFirebaseAdminSession()) {
            try {
              await adminSetGameModeFirestore({
                mode: gameTimeRef.current,
                spec: forcedOutcomesRef.current[gameTimeRef.current],
                winRatePercent: pct,
              });
              fsSynced = true;
            } catch {
              // ignore
            }
          }
          try {
            const res = await apiFetch(getApiUrl('/api/admin/win-ratio'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-admin-pin': adminPinRef.current || '786',
              },
              body: JSON.stringify({ pin: adminPinRef.current || '786', winRatePercent: pct }),
            });
            if (res.ok) {
              applyAdminSnapshot(await res.json());
              return true;
            }
          } catch {
            // ignore
          }
          if (fsSynced) {
            setWinRatePercent(pct);
            return true;
          }
          return false;
        }}
        onRefreshAdmin={async () => {
          await fetchAdminState();
        }}
        onTestEmailNotification={async () => {
          try {
            const res = await apiFetch(getApiUrl('/api/admin/notifications/test'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-admin-pin': adminPinRef.current || '786',
              },
              body: JSON.stringify({ pin: adminPinRef.current || '786' }),
            });
            if (res.ok) {
              const data = await res.json();
              applyAdminSnapshot(data);
              return Boolean(data.record?.emailStatus === 'sent');
            }
          } catch {
            // ignore
          }
          return false;
        }}
        onClearNotifications={async () => {
          try {
            const res = await apiFetch(getApiUrl('/api/admin/notifications/clear'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-admin-pin': adminPinRef.current || '786',
              },
              body: JSON.stringify({ pin: adminPinRef.current || '786' }),
            });
            if (res.ok) {
              applyAdminSnapshot(await res.json());
            }
          } catch {
            // ignore
          }
        }}
        onRefreshGameSettings={async () => {
          try {
            const res = await apiFetch(getApiUrl('/api/admin/refresh-settings'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-admin-pin': adminPinRef.current || '786',
              },
              body: JSON.stringify({ pin: adminPinRef.current || '786' }),
            });
            if (res.ok) {
              const snapshot = await res.json();
              forceTokensRef.current = { 30: null, 60: null, 180: null, 300: null };
              applyServerForcedMaps(
                snapshot.forcedOutcomes || { 30: null, 60: null, 180: null, 300: null },
                snapshot.forcedNumbers || { 30: null, 60: null, 180: null, 300: null },
                true,
                snapshot.forceTokens || { 30: null, 60: null, 180: null, 300: null }
              );
              applyAdminSnapshot(snapshot);
              showToast(
                language === 'ur'
                  ? 'تمام گیم سیٹنگز ریفریش ہو گئیں!'
                  : 'All game settings refreshed cleanly!'
              );
              return true;
            }
          } catch {
            // ignore
          }
          return false;
        }}
        onUpdateUserBalance={handleUpdateUserBalanceOnServer}
        onDeleteUser={handleDeleteUserOnServer}
        onUnblockPhone={handleUnblockPhoneOnServer}
        onPinVerified={(pin, snapshot) => {
          setAdminPin(pin);
          adminPinRef.current = pin;
          isAdminAuthRef.current = true;
          if (snapshot) {
            applyAdminSnapshot(snapshot);
          } else {
            void fetchAdminState(pin, true);
          }
        }}
        transactions={isAdminAuthenticated ? adminTransactions : transactions}
        onApproveDeposit={handleApproveDeposit}
        onRejectDeposit={handleRejectDeposit}
        onDeleteDeposit={handleDeleteDeposit}
        onEditDeposit={handleEditDeposit}
        onAddDeposit={handleAddDeposit}
        onApproveWithdraw={handleApproveWithdraw}
        onRejectWithdraw={handleRejectWithdraw}
        onDeleteWithdraw={handleDeleteWithdraw}
        onEditWithdraw={handleEditWithdraw}
        onAddWithdraw={handleAddWithdraw}
        balance={balance}
        onUpdateBalance={(newBal) => {
          if (currentUser) {
            handleUpdateUserBalanceOnServer(currentUser.id, 'set', newBal);
          } else {
            balanceRef.current = newBal;
            setBalance(newBal);
          }
        }}
        onResetBalance={handleResetBalance}
        onClearAllDeposits={handleClearAllDeposits}
        onClearAllWithdrawals={handleClearAllWithdrawals}
        onClearAllUserData={handleClearAllUserData}
        historyByMode={historyByMode}
        onDeleteHistoryItem={handleDeleteHistoryItem}
        onInjectHistoryItem={handleInjectHistoryItem}
        userBets={isAdminAuthenticated ? adminBets : userBets}
        onClearBets={async () => {
          try {
            await apiFetch(getApiUrl('/api/admin/bets/clear'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pin: adminPinRef.current }),
            });
          } catch {
            // ignore
          }
          userBetsRef.current = [];
          setUserBets([]);
          setAdminBets([]);
        }}
        currentUserId={currentUser?.id}
        language={language}
        isAuthenticated={isAdminAuthenticated}
        onAuthenticate={(status) => {
          isAdminAuthRef.current = status;
          setIsAdminAuthenticated(status);
        }}
      />

      {/* Front Loading Splash Screen (0% to 100%) */}
      {isLoadingSplash && (
        <SplashScreen
          onComplete={() => setIsLoadingSplash(false)}
          language={language}
        />
      )}
    </div>
  );
}
