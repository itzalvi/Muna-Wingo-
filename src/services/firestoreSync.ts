import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isAdminFirebaseEmail,
  OperationType,
} from '../firebase';
import type {
  BetCategory,
  ColorType,
  DrawResult,
  ForcedOutcomeSpec,
  GameTimeOption,
  PaymentTransaction,
  RegisteredUser,
  UserBet,
} from '../types/game';
import { getBigSmallForNumber, getColorsForNumber } from '../utils/gameRules';
import { getVipProgress } from '../utils/vip';

const MODES: GameTimeOption[] = [30, 60, 180, 300];

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export function isFirebaseVerifiedUser(): boolean {
  return Boolean(auth.currentUser && auth.currentUser.emailVerified);
}

export function isFirebaseAdminSession(): boolean {
  return Boolean(
    auth.currentUser &&
      auth.currentUser.emailVerified &&
      isAdminFirebaseEmail(auth.currentUser.email)
  );
}

function isFirestoreOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  const code =
    err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('failed to get document because the client is offline') ||
    msg.includes('network error')
  );
}

export async function ensureFirebaseUserDocs(
  fbUser: FirebaseUser,
  inviteCode?: string
): Promise<{
  user: RegisteredUser;
  balance: number;
  referralEarnings: number;
}> {
  const userPath = `users/${fbUser.uid}`;
  const privatePath = `users/${fbUser.uid}/private/info`;
  let snap;
  try {
    snap = await getDoc(doc(db, 'users', fbUser.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  let privateSnap = null;
  if (snap.exists()) {
    try {
      privateSnap = await getDoc(doc(db, 'users', fbUser.uid, 'private', 'info'));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, privatePath);
    }

    const d = snap.data() as Record<string, unknown>;
    const p = privateSnap?.exists() ? (privateSnap.data() as Record<string, unknown>) : {};
    const vipXp = typeof d.vipXp === 'number' ? d.vipXp : 0;
    const vip = getVipProgress(vipXp);
    const equippedBadgeLevel =
      typeof d.equippedBadgeLevel === 'number' ? d.equippedBadgeLevel : vip.currentTier.level;

    if (isAdminFirebaseEmail(fbUser.email)) {
      const adminPath = `admins/${fbUser.uid}`;
      try {
        const adminRef = doc(db, 'admins', fbUser.uid);
        const adminSnap = await getDocFromServer(adminRef).catch(() => getDoc(adminRef));
        if (!adminSnap.exists()) {
          await setDoc(adminRef, {
            uid: fbUser.uid,
            email: (fbUser.email || '').slice(0, 160),
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          const recheck = await getDocFromServer(doc(db, 'admins', fbUser.uid)).catch(() => null);
          if (!recheck?.exists()) {
            handleFirestoreError(err, OperationType.WRITE, adminPath);
          }
        }
      }
    }

    const balance = typeof d.balance === 'number' ? d.balance : 10;
    const referralEarnings = typeof d.referralEarnings === 'number' ? d.referralEarnings : 0;

    return {
      user: {
        id: fbUser.uid,
        fullName: String(d.fullName || fbUser.displayName || 'Player'),
        phone: String(p.phone || fbUser.email || fbUser.uid.slice(0, 11)),
        email: String(p.email || fbUser.email || ''),
        authProvider: 'google',
        inviteCode: typeof d.inviteCode === 'string' ? d.inviteCode : undefined,
        balance,
        referralEarnings,
        vipXp,
        vipLevel: vip.currentTier.level,
        equippedBadgeLevel,
        maxWithdrawLimit: vip.currentTier.maxWithdraw,
        createdAt: toMillis(d.createdAt),
      },
      balance,
      referralEarnings,
    };
  }

  const cleanName = (fbUser.displayName || fbUser.email?.split('@')[0] || 'Player').slice(0, 80);
  const cleanInvite = inviteCode?.trim() ? inviteCode.trim().slice(0, 64) : undefined;
  const fallbackPhone = fbUser.phoneNumber || 'google-account';

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', fbUser.uid), {
      uid: fbUser.uid,
      fullName: cleanName,
      balance: 10,
      referralEarnings: 0,
      vipXp: 0,
      equippedBadgeLevel: 0,
      ...(cleanInvite ? { inviteCode: cleanInvite } : {}),
      role: 'player',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', fbUser.uid, 'private', 'info'), {
      uid: fbUser.uid,
      phone: fallbackPhone.slice(0, 24),
      email: (fbUser.email || '').slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (isAdminFirebaseEmail(fbUser.email)) {
      batch.set(doc(db, 'admins', fbUser.uid), {
        uid: fbUser.uid,
        email: (fbUser.email || '').slice(0, 160),
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }

  const vip = getVipProgress(0);
  return {
    user: {
      id: fbUser.uid,
      fullName: cleanName,
      phone: fbUser.email || fallbackPhone,
      email: fbUser.email || '',
      authProvider: 'google',
      inviteCode: cleanInvite,
      balance: 10,
      referralEarnings: 0,
      vipXp: 0,
      vipLevel: vip.currentTier.level,
      equippedBadgeLevel: 0,
      maxWithdrawLimit: vip.currentTier.maxWithdraw,
      createdAt: Date.now(),
    },
    balance: 10,
    referralEarnings: 0,
  };
}

export async function createFirestoreDeposit(params: {
  uid: string;
  userName: string;
  userPhone: string;
  tx: PaymentTransaction;
}): Promise<PaymentTransaction> {
  const { uid, userName, userPhone, tx } = params;
  const txPath = `transactions/${tx.id}`;
  try {
    await setDoc(doc(db, 'transactions', tx.id), {
      id: tx.id,
      userId: uid,
      userName: userName.slice(0, 80),
      userPhone: userPhone.slice(0, 24),
      type: 'deposit',
      method: tx.method,
      amount: tx.amount,
      bonusAmount: tx.bonusAmount || 0,
      accountNumber: tx.accountNumber.slice(0, 32),
      accountTitle: (tx.accountTitle || userName || 'Player').slice(0, 80),
      ...(tx.trxId ? { trxId: tx.trxId.slice(0, 64) } : {}),
      status: 'pending',
      ...(tx.note ? { note: tx.note.slice(0, 200) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, txPath);
  }
  return { ...tx, userId: uid, userName, userPhone, status: 'pending' };
}

export async function createFirestoreWithdraw(params: {
  uid: string;
  userName: string;
  userPhone: string;
  tx: PaymentTransaction;
  nextBalance: number;
}): Promise<PaymentTransaction> {
  const { uid, userName, userPhone, tx, nextBalance } = params;
  const txPath = `transactions/${tx.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'transactions', tx.id), {
      id: tx.id,
      userId: uid,
      userName: userName.slice(0, 80),
      userPhone: userPhone.slice(0, 24),
      type: 'withdraw',
      method: tx.method,
      amount: tx.amount,
      accountNumber: tx.accountNumber.slice(0, 32),
      accountTitle: (tx.accountTitle || userName || 'Player').slice(0, 80),
      ...(tx.trxId ? { trxId: tx.trxId.slice(0, 64) } : {}),
      status: 'pending',
      ...(tx.note ? { note: tx.note.slice(0, 200) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid), {
      balance: Math.max(0, Math.round(nextBalance * 100) / 100),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, txPath);
  }
  return { ...tx, userId: uid, userName, userPhone, status: 'pending' };
}

export async function createFirestoreBet(params: {
  uid: string;
  userName: string;
  userPhone: string;
  bet: UserBet;
  nextBalance: number;
  nextVipXp: number;
  nextBadgeLevel: number;
}): Promise<void> {
  const { uid, userName, userPhone, bet, nextBalance, nextVipXp, nextBadgeLevel } = params;
  const betPath = `bets/${bet.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'bets', bet.id), {
      id: bet.id,
      userId: uid,
      userName: userName.slice(0, 80),
      userPhone: userPhone.slice(0, 24),
      mode: bet.mode || 60,
      period: bet.period,
      category: bet.category,
      selection: String(bet.selection).slice(0, 32),
      contractMoney: bet.contractMoney,
      quantity: bet.quantity,
      totalAmount: bet.totalAmount,
      multiplier: bet.multiplier,
      status: 'pending',
      winAmount: 0,
      ...(bet.roundHash ? { roundHash: bet.roundHash.slice(0, 128) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid), {
      balance: Math.max(0, Math.round(nextBalance * 100) / 100),
      vipXp: Math.max(0, Math.round(nextVipXp * 100) / 100),
      equippedBadgeLevel: nextBadgeLevel,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, betPath);
  }
}

export async function settleFirestoreBets(params: {
  uid: string;
  settledBets: UserBet[];
  newBalance: number;
}): Promise<void> {
  const { uid, settledBets, newBalance } = params;
  if (!settledBets.length) return;
  try {
    const batch = writeBatch(db);
    for (const bet of settledBets) {
      batch.update(doc(db, 'bets', bet.id), {
        status: bet.status,
        winAmount: bet.winAmount || 0,
        profit: typeof bet.profit === 'number' ? bet.profit : 0,
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(doc(db, 'users', uid), {
      balance: Math.max(0, Math.round(newBalance * 100) / 100),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

function mapTransactionDoc(raw: Record<string, unknown>): PaymentTransaction {
  return {
    id: String(raw.id || ''),
    userId: typeof raw.userId === 'string' ? raw.userId : undefined,
    userName: typeof raw.userName === 'string' ? raw.userName : undefined,
    userPhone: typeof raw.userPhone === 'string' ? raw.userPhone : undefined,
    type: raw.type === 'withdraw' ? 'withdraw' : 'deposit',
    method: raw.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
    amount: Number(raw.amount) || 0,
    bonusAmount: typeof raw.bonusAmount === 'number' ? raw.bonusAmount : undefined,
    accountNumber: String(raw.accountNumber || ''),
    accountTitle: String(raw.accountTitle || 'Player'),
    trxId: typeof raw.trxId === 'string' ? raw.trxId : undefined,
    status:
      raw.status === 'completed' ||
      raw.status === 'rejected' ||
      raw.status === 'processing'
        ? raw.status
        : 'pending',
    note: typeof raw.note === 'string' ? raw.note : undefined,
    timestamp: toMillis(raw.createdAt),
  };
}

function mapBetDoc(raw: Record<string, unknown>): UserBet {
  const cat = String(raw.category || 'color') as BetCategory;
  const selRaw = String(raw.selection ?? '');
  return {
    id: String(raw.id || ''),
    userId: typeof raw.userId === 'string' ? raw.userId : undefined,
    userName: typeof raw.userName === 'string' ? raw.userName : undefined,
    userPhone: typeof raw.userPhone === 'string' ? raw.userPhone : undefined,
    mode: ([30, 60, 180, 300].includes(Number(raw.mode))
      ? Number(raw.mode)
      : 60) as GameTimeOption,
    period: String(raw.period || ''),
    category: cat,
    selection: cat === 'number' && /^\d+$/.test(selRaw) ? Number(selRaw) : selRaw,
    contractMoney: Number(raw.contractMoney) || Number(raw.totalAmount) || 1,
    quantity: Number(raw.quantity) || 1,
    totalAmount: Number(raw.totalAmount) || 0,
    multiplier: Number(raw.multiplier) || 1,
    status:
      raw.status === 'won' || raw.status === 'lost' ? raw.status : 'pending',
    winAmount: Number(raw.winAmount) || 0,
    profit: typeof raw.profit === 'number' ? raw.profit : undefined,
    roundHash: typeof raw.roundHash === 'string' ? raw.roundHash : undefined,
    timestamp: toMillis(raw.createdAt),
  };
}

function mapDrawDoc(raw: Record<string, unknown>): DrawResult {
  const num = Number(raw.number) || 0;
  const primary: ColorType = raw.primaryColor === 'green' ? 'green' : 'red';
  const colors: ColorType[] = raw.hasViolet ? [primary, 'violet'] : getColorsForNumber(num);
  return {
    period: String(raw.period || ''),
    number: num,
    bigSmall: raw.bigSmall === 'Big' ? 'Big' : getBigSmallForNumber(num),
    colors,
    commitHash: typeof raw.commitHash === 'string' ? raw.commitHash : undefined,
    serverSeed: typeof raw.serverSeed === 'string' ? raw.serverSeed : undefined,
    timestamp: toMillis(raw.createdAt),
  };
}

export function subscribePlayerFirestoreState(
  uid: string,
  callbacks: {
    onUserUpdate: (patch: {
      fullName?: string;
      balance?: number;
      referralEarnings?: number;
      vipXp?: number;
      equippedBadgeLevel?: number;
      phone?: string;
      email?: string;
    }) => void;
    onTransactionsUpdate: (txs: PaymentTransaction[]) => void;
    onBetsUpdate: (bets: UserBet[]) => void;
  }
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];

  const userPath = `users/${uid}`;
  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Record<string, unknown>;
        callbacks.onUserUpdate({
          fullName: typeof d.fullName === 'string' ? d.fullName : undefined,
          balance: typeof d.balance === 'number' ? d.balance : undefined,
          referralEarnings:
            typeof d.referralEarnings === 'number' ? d.referralEarnings : undefined,
          vipXp: typeof d.vipXp === 'number' ? d.vipXp : undefined,
          equippedBadgeLevel:
            typeof d.equippedBadgeLevel === 'number' ? d.equippedBadgeLevel : undefined,
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, userPath);
      }
    )
  );

  const privatePath = `users/${uid}/private/info`;
  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'private', 'info'),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Record<string, unknown>;
        callbacks.onUserUpdate({
          phone: typeof d.phone === 'string' ? d.phone : undefined,
          email: typeof d.email === 'string' ? d.email : undefined,
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, privatePath);
      }
    )
  );

  const txQuery = query(collection(db, 'transactions'), where('userId', '==', uid));
  unsubs.push(
    onSnapshot(
      txQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => mapTransactionDoc(d.data() as Record<string, unknown>))
          .sort((a, b) => b.timestamp - a.timestamp);
        callbacks.onTransactionsUpdate(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'transactions');
      }
    )
  );

  const betQuery = query(collection(db, 'bets'), where('userId', '==', uid));
  unsubs.push(
    onSnapshot(
      betQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => mapBetDoc(d.data() as Record<string, unknown>))
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 120);
        callbacks.onBetsUpdate(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'bets');
      }
    )
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export function subscribeDrawsFirestore(
  onModeDraws: (mode: GameTimeOption, draws: DrawResult[]) => void
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  for (const mode of MODES) {
    const drawsPath = `game_modes/${mode}/draws`;
    const q = query(
      collection(db, 'game_modes', String(mode), 'draws'),
      where('period', '>=', '0'),
      orderBy('period', 'desc'),
      limit(80)
    );
    unsubs.push(
      onSnapshot(
        q,
        (snap) => {
          if (snap.empty) return;
          const list = snap.docs.map((d) =>
            mapDrawDoc(d.data() as Record<string, unknown>)
          );
          for (const draw of list) {
            if (isValidFirestoreId(draw.period)) {
              fsKnownDocSignatures.set(`draw:${mode}:${draw.period}`, String(draw.number));
            }
          }
          onModeDraws(mode, list);
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, drawsPath);
        }
      )
    );
  }
  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export function subscribeAdminFirestore(callbacks: {
  onUsers: (users: RegisteredUser[]) => void;
  onTransactions: (txs: PaymentTransaction[]) => void;
  onBets: (bets: UserBet[]) => void;
  onGameModes: (
    forcedOutcomes: Record<GameTimeOption, ForcedOutcomeSpec | null>,
    forcedNumbers: Record<GameTimeOption, number | null>,
    winRatePercent?: number
  ) => void;
}): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const privateCache = new Map<string, { phone?: string; email?: string }>();

  let latestUsersRaw: Array<{ id: string; data: Record<string, unknown> }> = [];

  const emitMergedUsers = () => {
    const list: RegisteredUser[] = latestUsersRaw
      .map(({ id, data }) => {
        const priv = privateCache.get(id) || {};
        const vipXp = typeof data.vipXp === 'number' ? data.vipXp : 0;
        const vip = getVipProgress(vipXp);
          return {
            id,
            fullName: String(data.fullName || 'Player'),
            phone: priv.phone || priv.email || id.slice(0, 11),
            email: priv.email,
            authProvider: 'google' as const,
            inviteCode:
              typeof data.inviteCode === 'string' ? data.inviteCode : undefined,
            balance: typeof data.balance === 'number' ? data.balance : 0,
            referralEarnings:
              typeof data.referralEarnings === 'number' ? data.referralEarnings : 0,
            vipXp,
            vipLevel: vip.currentTier.level,
            equippedBadgeLevel:
              typeof data.equippedBadgeLevel === 'number'
                ? data.equippedBadgeLevel
                : vip.currentTier.level,
            maxWithdrawLimit: vip.currentTier.maxWithdraw,
            createdAt: toMillis(data.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      for (const u of list) {
        if (isValidFirestoreId(u.id)) {
          fsKnownDocSignatures.set(`user:${u.id}`, buildUserSignature(u));
        }
      }
      callbacks.onUsers(list);
    };

  unsubs.push(
    onSnapshot(
      collection(db, 'users'),
      (snap) => {
        latestUsersRaw = snap.docs.map((d) => ({
          id: d.id,
          data: d.data() as Record<string, unknown>,
        }));
        emitMergedUsers();
        for (const u of latestUsersRaw) {
          if (!privateCache.has(u.id)) {
            privateCache.set(u.id, {});
            void getDoc(doc(db, 'users', u.id, 'private', 'info'))
              .then((pSnap) => {
                if (pSnap.exists()) {
                  const pd = pSnap.data() as Record<string, unknown>;
                  privateCache.set(u.id, {
                    phone: typeof pd.phone === 'string' ? pd.phone : undefined,
                    email: typeof pd.email === 'string' ? pd.email : undefined,
                  });
                  emitMergedUsers();
                }
              })
              .catch(() => {});
          }
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'users');
      }
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'transactions'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapTransactionDoc(d.data() as Record<string, unknown>))
          .sort((a, b) => b.timestamp - a.timestamp);
        for (const tx of list) {
          if (isValidFirestoreId(tx.id)) {
            fsKnownDocSignatures.set(`tx:${tx.id}`, buildTxSignature(tx));
          }
        }
        callbacks.onTransactions(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'transactions');
      }
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'bets'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapBetDoc(d.data() as Record<string, unknown>))
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 250);
        for (const b of list) {
          if (isValidFirestoreId(b.id)) {
            fsKnownDocSignatures.set(`bet:${b.id}`, buildBetSignature(b));
          }
        }
        callbacks.onBets(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'bets');
      }
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'game_modes'),
      (snap) => {
        const forcedOutcomes: Record<GameTimeOption, ForcedOutcomeSpec | null> = {
          30: null,
          60: null,
          180: null,
          300: null,
        };
        const forcedNumbers: Record<GameTimeOption, number | null> = {
          30: null,
          60: null,
          180: null,
          300: null,
        };
        let winPct: number | undefined;
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          const m = Number(data.mode || d.id) as GameTimeOption;
          if (!MODES.includes(m)) continue;
          if (typeof data.winRatePercent === 'number') {
            winPct = data.winRatePercent;
          }
          const kind = String(data.forcedKind || 'auto');
          if (kind === 'number' && typeof data.forcedNumber === 'number') {
            forcedOutcomes[m] = {
              kind: 'number',
              number: data.forcedNumber,
              targetPeriod:
                typeof data.targetPeriod === 'string' ? data.targetPeriod : undefined,
              persistent: Boolean(data.persistent),
              setAt: typeof data.setAt === 'number' ? data.setAt : undefined,
            };
            forcedNumbers[m] = data.forcedNumber;
          } else if (
            kind === 'bigSmall' &&
            (data.forcedBigSmall === 'Big' || data.forcedBigSmall === 'Small')
          ) {
            forcedOutcomes[m] = {
              kind: 'bigSmall',
              bigSmall: data.forcedBigSmall,
              targetPeriod:
                typeof data.targetPeriod === 'string' ? data.targetPeriod : undefined,
              persistent: Boolean(data.persistent),
              setAt: typeof data.setAt === 'number' ? data.setAt : undefined,
            };
          } else if (
            kind === 'color' &&
            (data.forcedColor === 'green' ||
              data.forcedColor === 'violet' ||
              data.forcedColor === 'red')
          ) {
            forcedOutcomes[m] = {
              kind: 'color',
              color: data.forcedColor,
              targetPeriod:
                typeof data.targetPeriod === 'string' ? data.targetPeriod : undefined,
              persistent: Boolean(data.persistent),
              setAt: typeof data.setAt === 'number' ? data.setAt : undefined,
            };
          }
        }
        callbacks.onGameModes(forcedOutcomes, forcedNumbers, winPct);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'game_modes');
      }
    )
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

const fsKnownDocSignatures = new Map<string, string>();
const fsInFlightDrawPublishes = new Map<string, Promise<void>>();
let adminCloudSyncInFlight = false;

function isValidFirestoreId(val: unknown): val is string {
  return typeof val === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(val);
}

function sanitizeSafePhone(raw?: string, fallbackId?: string): string {
  const cleaned = String(raw || fallbackId || '03000000000').trim();
  const safe = cleaned.length >= 5 ? cleaned : cleaned.padEnd(5, '0');
  return safe.slice(0, 24);
}

function sanitizeSafeAccountNumber(raw?: string, fallbackPhone?: string): string {
  const cleaned = String(raw || fallbackPhone || '03000000000').trim();
  const safe = cleaned.length >= 5 ? cleaned : cleaned.padEnd(5, '0');
  return safe.slice(0, 32);
}

function buildUserSignature(u: RegisteredUser): string {
  const bal = Math.max(0, Math.round((Number(u.balance) || 0) * 100) / 100);
  const ref = Math.max(0, Math.round((Number(u.referralEarnings) || 0) * 100) / 100);
  const xp = Math.max(0, Math.round((Number(u.vipXp) || 0) * 100) / 100);
  const badge = typeof u.equippedBadgeLevel === 'number' ? Math.max(0, Math.min(6, Math.floor(u.equippedBadgeLevel))) : 0;
  return `${u.fullName}|${bal}|${ref}|${xp}|${badge}|${u.phone}|${u.email || ''}`;
}

function buildTxSignature(tx: PaymentTransaction): string {
  return `${tx.status}|${tx.amount}|${tx.bonusAmount || 0}|${tx.method}|${tx.accountNumber}|${tx.trxId || ''}`;
}

function buildBetSignature(b: UserBet): string {
  return `${b.status}|${b.winAmount || 0}|${typeof b.profit === 'number' ? b.profit : 0}`;
}

export async function adminApproveTransactionFirestore(
  tx: PaymentTransaction,
  fallbackUser?: RegisteredUser
): Promise<void> {
  if (!isFirebaseAdminSession() || !isValidFirestoreId(tx.id)) return;
  const txRef = doc(db, 'transactions', tx.id);
  const txSnap = await getDoc(txRef);

  const batch = writeBatch(db);
  if (tx.userId && isValidFirestoreId(tx.userId)) {
    const userRef = doc(db, 'users', tx.userId);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const currentBal = Number(userSnap.data().balance) || 0;
      if (tx.type === 'deposit' && tx.status !== 'completed') {
        const credit = tx.amount + (tx.bonusAmount || 0);
        batch.update(userRef, {
          balance: Math.round((currentBal + credit) * 100) / 100,
          updatedAt: serverTimestamp(),
        });
      } else if (tx.type === 'withdraw' && tx.status === 'rejected') {
        batch.update(userRef, {
          balance: Math.max(0, Math.round((currentBal - tx.amount) * 100) / 100),
          updatedAt: serverTimestamp(),
        });
      }
    } else if (fallbackUser) {
      const baseBal = Math.max(0, Number(fallbackUser.balance) || 0);
      const nextBal =
        tx.type === 'deposit' && tx.status !== 'completed'
          ? Math.round((baseBal + tx.amount + (tx.bonusAmount || 0)) * 100) / 100
          : tx.type === 'withdraw' && tx.status === 'rejected'
          ? Math.max(0, Math.round((baseBal - tx.amount) * 100) / 100)
          : baseBal;
      batch.set(userRef, {
        uid: tx.userId,
        fullName: (fallbackUser.fullName || 'Player').slice(0, 80) || 'Player',
        balance: Math.min(100000000, nextBal),
        referralEarnings: Math.max(0, Math.min(100000000, Number(fallbackUser.referralEarnings) || 0)),
        vipXp: Math.max(0, Math.min(100000000, Number(fallbackUser.vipXp) || 0)),
        equippedBadgeLevel: Math.max(0, Math.min(6, Math.floor(Number(fallbackUser.equippedBadgeLevel) || 0))),
        ...(fallbackUser.inviteCode ? { inviteCode: fallbackUser.inviteCode.slice(0, 64) } : {}),
        role: 'player',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', tx.userId, 'private', 'info'), {
        uid: tx.userId,
        phone: sanitizeSafePhone(fallbackUser.phone, tx.userId),
        ...(fallbackUser.email ? { email: fallbackUser.email.slice(0, 160) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }
  if (txSnap.exists()) {
    batch.update(txRef, {
      status: 'completed',
      updatedAt: serverTimestamp(),
    });
  } else if (tx.userId && isValidFirestoreId(tx.userId)) {
    batch.set(txRef, {
      id: tx.id,
      userId: tx.userId,
      ...(tx.userName ? { userName: tx.userName.slice(0, 80) } : {}),
      ...(tx.userPhone ? { userPhone: sanitizeSafePhone(tx.userPhone, tx.userId) } : {}),
      type: tx.type === 'withdraw' ? 'withdraw' : 'deposit',
      method: tx.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
      amount: Math.max(1, Math.min(10000000, Number(tx.amount) || 1)),
      ...(typeof tx.bonusAmount === 'number' ? { bonusAmount: Math.max(0, tx.bonusAmount) } : {}),
      accountNumber: sanitizeSafeAccountNumber(tx.accountNumber, tx.userPhone),
      accountTitle: (tx.accountTitle || tx.userName || 'Player').slice(0, 80) || 'Player',
      ...(tx.trxId ? { trxId: tx.trxId.slice(0, 64) } : {}),
      status: 'completed',
      ...(tx.note ? { note: tx.note.slice(0, 200) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    return;
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `transactions/${tx.id}`);
  }
}

export async function adminRejectTransactionFirestore(
  tx: PaymentTransaction,
  fallbackUser?: RegisteredUser
): Promise<void> {
  if (!isFirebaseAdminSession() || !isValidFirestoreId(tx.id)) return;
  const txRef = doc(db, 'transactions', tx.id);
  const txSnap = await getDoc(txRef);

  const batch = writeBatch(db);
  if (tx.userId && isValidFirestoreId(tx.userId)) {
    const userRef = doc(db, 'users', tx.userId);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const currentBal = Number(userSnap.data().balance) || 0;
      if (tx.type === 'withdraw' && tx.status !== 'rejected') {
        batch.update(userRef, {
          balance: Math.round((currentBal + tx.amount) * 100) / 100,
          updatedAt: serverTimestamp(),
        });
      } else if (tx.type === 'deposit' && tx.status === 'completed') {
        const revert = tx.amount + (tx.bonusAmount || 0);
        batch.update(userRef, {
          balance: Math.max(0, Math.round((currentBal - revert) * 100) / 100),
          updatedAt: serverTimestamp(),
        });
      }
    } else if (fallbackUser) {
      const baseBal = Math.max(0, Number(fallbackUser.balance) || 0);
      const nextBal =
        tx.type === 'withdraw' && tx.status !== 'rejected'
          ? Math.round((baseBal + tx.amount) * 100) / 100
          : tx.type === 'deposit' && tx.status === 'completed'
          ? Math.max(0, Math.round((baseBal - (tx.amount + (tx.bonusAmount || 0))) * 100) / 100)
          : baseBal;
      batch.set(userRef, {
        uid: tx.userId,
        fullName: (fallbackUser.fullName || 'Player').slice(0, 80) || 'Player',
        balance: Math.min(100000000, nextBal),
        referralEarnings: Math.max(0, Math.min(100000000, Number(fallbackUser.referralEarnings) || 0)),
        vipXp: Math.max(0, Math.min(100000000, Number(fallbackUser.vipXp) || 0)),
        equippedBadgeLevel: Math.max(0, Math.min(6, Math.floor(Number(fallbackUser.equippedBadgeLevel) || 0))),
        ...(fallbackUser.inviteCode ? { inviteCode: fallbackUser.inviteCode.slice(0, 64) } : {}),
        role: 'player',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', tx.userId, 'private', 'info'), {
        uid: tx.userId,
        phone: sanitizeSafePhone(fallbackUser.phone, tx.userId),
        ...(fallbackUser.email ? { email: fallbackUser.email.slice(0, 160) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }
  if (txSnap.exists()) {
    batch.update(txRef, {
      status: 'rejected',
      updatedAt: serverTimestamp(),
    });
  } else if (tx.userId && isValidFirestoreId(tx.userId)) {
    batch.set(txRef, {
      id: tx.id,
      userId: tx.userId,
      ...(tx.userName ? { userName: tx.userName.slice(0, 80) } : {}),
      ...(tx.userPhone ? { userPhone: sanitizeSafePhone(tx.userPhone, tx.userId) } : {}),
      type: tx.type === 'withdraw' ? 'withdraw' : 'deposit',
      method: tx.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
      amount: Math.max(1, Math.min(10000000, Number(tx.amount) || 1)),
      ...(typeof tx.bonusAmount === 'number' ? { bonusAmount: Math.max(0, tx.bonusAmount) } : {}),
      accountNumber: sanitizeSafeAccountNumber(tx.accountNumber, tx.userPhone),
      accountTitle: (tx.accountTitle || tx.userName || 'Player').slice(0, 80) || 'Player',
      ...(tx.trxId ? { trxId: tx.trxId.slice(0, 64) } : {}),
      status: 'rejected',
      ...(tx.note ? { note: tx.note.slice(0, 200) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    return;
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `transactions/${tx.id}`);
  }
}

export async function adminEditTransactionFirestore(
  txId: string,
  updated: Partial<PaymentTransaction>
): Promise<void> {
  const txRef = doc(db, 'transactions', txId);
  const txSnap = await getDoc(txRef);
  if (!txSnap.exists()) return;
  try {
    await updateDoc(txRef, {
      ...(updated.status ? { status: updated.status } : {}),
      ...(typeof updated.amount === 'number' ? { amount: updated.amount } : {}),
      ...(typeof updated.bonusAmount === 'number'
        ? { bonusAmount: updated.bonusAmount }
        : {}),
      ...(updated.method ? { method: updated.method } : {}),
      ...(updated.accountNumber ? { accountNumber: updated.accountNumber } : {}),
      ...(updated.accountTitle ? { accountTitle: updated.accountTitle } : {}),
      ...(updated.trxId ? { trxId: updated.trxId } : {}),
      ...(updated.note ? { note: updated.note } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `transactions/${txId}`);
  }
}

export async function adminDeleteTransactionFirestore(txId: string): Promise<void> {
  try {
    const snap = await getDoc(doc(db, 'transactions', txId));
    if (snap.exists()) {
      await deleteDoc(doc(db, 'transactions', txId));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `transactions/${txId}`);
  }
}

export async function adminUpdateUserBalanceFirestore(
  userId: string,
  action: 'set' | 'add' | 'deduct' | 'reset',
  amount: number,
  fallbackUser?: RegisteredUser
): Promise<void> {
  if (!isFirebaseAdminSession() || !isValidFirestoreId(userId)) return;
  const userRef = doc(db, 'users', userId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) {
    if (!fallbackUser) return;
    const baseBal = Math.max(0, Number(fallbackUser.balance) || 0);
    const next =
      action === 'reset'
        ? 0
        : action === 'add'
        ? Math.max(0, Math.round((baseBal + amount) * 100) / 100)
        : action === 'deduct'
        ? Math.max(0, Math.round((baseBal - amount) * 100) / 100)
        : Math.max(0, Math.round(amount * 100) / 100);
    try {
      const batch = writeBatch(db);
      batch.set(userRef, {
        uid: userId,
        fullName: (fallbackUser.fullName || 'Player').slice(0, 80) || 'Player',
        balance: Math.min(100000000, next),
        referralEarnings: Math.max(0, Math.min(100000000, Number(fallbackUser.referralEarnings) || 0)),
        vipXp: Math.max(0, Math.min(100000000, Number(fallbackUser.vipXp) || 0)),
        equippedBadgeLevel: Math.max(0, Math.min(6, Math.floor(Number(fallbackUser.equippedBadgeLevel) || 0))),
        ...(fallbackUser.inviteCode ? { inviteCode: fallbackUser.inviteCode.slice(0, 64) } : {}),
        role: 'player',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', userId, 'private', 'info'), {
        uid: userId,
        phone: sanitizeSafePhone(fallbackUser.phone, userId),
        ...(fallbackUser.email ? { email: fallbackUser.email.slice(0, 160) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${userId}`);
    }
    return;
  }
  const current = Number(snap.data().balance) || 0;
  const next =
    action === 'reset'
      ? 0
      : action === 'add'
      ? Math.max(0, Math.round((current + amount) * 100) / 100)
      : action === 'deduct'
      ? Math.max(0, Math.round((current - amount) * 100) / 100)
      : Math.max(0, Math.round(amount * 100) / 100);
  try {
    await updateDoc(userRef, {
      balance: next,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
  }
}

export async function adminDeleteUserFirestore(userId: string): Promise<void> {
  try {
    const userRef = doc(db, 'users', userId);
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    await deleteDoc(doc(db, 'users', userId, 'private', 'info')).catch(() => {});
    await deleteDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${userId}`);
  }
}

export async function adminSetGameModeFirestore(params: {
  mode: GameTimeOption;
  spec: ForcedOutcomeSpec | null;
  winRatePercent?: number;
}): Promise<void> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid || !isFirebaseAdminSession()) return;
  const { mode, spec, winRatePercent } = params;
  const path = `game_modes/${mode}`;
  try {
    await setDoc(doc(db, 'game_modes', String(mode)), {
      mode,
      forcedKind: spec ? spec.kind : 'auto',
      ...(spec?.kind === 'number' && typeof spec.number === 'number'
        ? { forcedNumber: spec.number }
        : {}),
      ...(spec?.kind === 'bigSmall' && spec.bigSmall
        ? { forcedBigSmall: spec.bigSmall }
        : {}),
      ...(spec?.kind === 'color' && spec.color ? { forcedColor: spec.color } : {}),
      ...(spec?.targetPeriod ? { targetPeriod: spec.targetPeriod } : {}),
      ...(typeof winRatePercent === 'number' ? { winRatePercent } : {}),
      ...(spec ? { persistent: Boolean(spec.persistent), setAt: Date.now() } : {}),
      updatedByUid: adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminPublishDrawFirestore(
  mode: GameTimeOption,
  result: DrawResult
): Promise<void> {
  if (!isFirebaseAdminSession()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!MODES.includes(Number(mode) as GameTimeOption)) return;
  const cleanPeriod = String(result.period || '').trim();
  if (!isValidFirestoreId(cleanPeriod) || cleanPeriod.length < 6 || cleanPeriod.length > 32) return;

  const cacheKey = `draw:${mode}:${cleanPeriod}`;
  if (fsKnownDocSignatures.has(cacheKey)) return;

  const existingTask = fsInFlightDrawPublishes.get(cacheKey);
  if (existingTask) {
    return existingTask;
  }

  const task = (async () => {
    const path = `game_modes/${mode}/draws/${cleanPeriod}`;
    const safeNum = Math.max(0, Math.min(9, Math.floor(Number(result.number) || 0)));
    const safeColors = getColorsForNumber(safeNum);
    const primaryColor = safeColors.includes('green') ? 'green' : 'red';
    const hasViolet = safeColors.includes('violet');
    const safeBigSmall = getBigSmallForNumber(safeNum);
    const cleanCommit =
      typeof result.commitHash === 'string' && result.commitHash.trim().length > 0
        ? result.commitHash.trim().slice(0, 128)
        : '';
    const cleanSeed =
      typeof result.serverSeed === 'string' && result.serverSeed.trim().length > 0
        ? result.serverSeed.trim().slice(0, 128)
        : '';
    const drawRef = doc(db, 'game_modes', String(mode), 'draws', cleanPeriod);

    try {
      const existing = await getDocFromServer(drawRef).catch((err) => {
        if (isFirestoreOfflineError(err)) throw err;
        return getDoc(drawRef);
      });
      if (existing.exists()) {
        fsKnownDocSignatures.set(cacheKey, String(safeNum));
        return;
      }
      await setDoc(drawRef, {
        period: cleanPeriod,
        number: safeNum,
        bigSmall: safeBigSmall,
        primaryColor,
        hasViolet,
        ...(cleanCommit ? { commitHash: cleanCommit } : {}),
        ...(cleanSeed ? { serverSeed: cleanSeed } : {}),
        createdAt: serverTimestamp(),
      });
      fsKnownDocSignatures.set(cacheKey, String(safeNum));
    } catch (err) {
      if (isFirestoreOfflineError(err)) {
        return;
      }
      // Because draws/{periodId} sets `allow update: if false`, concurrent tabs/calls
      // racing between getDoc and setDoc hit permission-denied even though the draw was saved.
      const recheck = await getDocFromServer(drawRef).catch(() => getDoc(drawRef).catch(() => null));
      if (recheck?.exists()) {
        fsKnownDocSignatures.set(cacheKey, String(safeNum));
        return;
      }
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  })().finally(() => {
    fsInFlightDrawPublishes.delete(cacheKey);
  });

  fsInFlightDrawPublishes.set(cacheKey, task);
  return task;
}

export async function adminDeleteDrawFirestore(
  mode: GameTimeOption,
  period: string
): Promise<void> {
  if (!isFirebaseAdminSession()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const cleanPeriod = String(period || '').trim();
  if (!MODES.includes(Number(mode) as GameTimeOption) || !isValidFirestoreId(cleanPeriod)) return;
  const path = `game_modes/${mode}/draws/${cleanPeriod}`;
  try {
    const drawRef = doc(db, 'game_modes', String(mode), 'draws', cleanPeriod);
    const snap = await getDoc(drawRef);
    if (snap.exists()) {
      await deleteDoc(drawRef);
    }
    fsKnownDocSignatures.delete(`draw:${mode}:${cleanPeriod}`);
  } catch (err) {
    if (isFirestoreOfflineError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncAdminSnapshotToFirestore(params: {
  users: RegisteredUser[];
  transactions: PaymentTransaction[];
  bets: UserBet[];
  historyByMode?: Record<GameTimeOption, DrawResult[]>;
}): Promise<void> {
  if (!isFirebaseAdminSession() || adminCloudSyncInFlight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  adminCloudSyncInFlight = true;
  try {
    // 1. Sync users & private phone info
    for (const u of params.users) {
      if (!isValidFirestoreId(u.id)) continue;
      const sig = buildUserSignature(u);
      const userKey = `user:${u.id}`;
      if (fsKnownDocSignatures.get(userKey) === sig) continue;

      const userRef = doc(db, 'users', u.id);
      const privRef = doc(db, 'users', u.id, 'private', 'info');
      const snap = await getDoc(userRef);
      const safeName = (u.fullName || 'Player').trim().slice(0, 80) || 'Player';
      const safeBal = Math.max(0, Math.min(100000000, Math.round((Number(u.balance) || 0) * 100) / 100));
      const safeRef = Math.max(0, Math.min(100000000, Math.round((Number(u.referralEarnings) || 0) * 100) / 100));
      const safeXp = Math.max(0, Math.min(100000000, Math.round((Number(u.vipXp) || 0) * 100) / 100));
      const safeBadge = Math.max(0, Math.min(6, Math.floor(Number(u.equippedBadgeLevel) || 0)));
      const safePhone = sanitizeSafePhone(u.phone, u.id);

      if (!snap.exists()) {
        const batch = writeBatch(db);
        batch.set(userRef, {
          uid: u.id,
          fullName: safeName,
          balance: safeBal,
          referralEarnings: safeRef,
          vipXp: safeXp,
          equippedBadgeLevel: safeBadge,
          ...(u.inviteCode && u.inviteCode.trim() ? { inviteCode: u.inviteCode.trim().slice(0, 64) } : {}),
          role: 'player',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(privRef, {
          uid: u.id,
          phone: safePhone,
          ...(u.email && u.email.trim() ? { email: u.email.trim().slice(0, 160) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        await updateDoc(userRef, {
          fullName: safeName,
          balance: safeBal,
          referralEarnings: safeRef,
          vipXp: safeXp,
          equippedBadgeLevel: safeBadge,
          updatedAt: serverTimestamp(),
        });
        const privSnap = await getDoc(privRef);
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            uid: u.id,
            phone: safePhone,
            ...(u.email && u.email.trim() ? { email: u.email.trim().slice(0, 160) } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      fsKnownDocSignatures.set(userKey, sig);
    }

    // 2. Sync deposits & withdrawals
    for (const tx of params.transactions.slice(0, 120)) {
      if (!isValidFirestoreId(tx.id) || !isValidFirestoreId(tx.userId)) continue;
      const sig = buildTxSignature(tx);
      const txKey = `tx:${tx.id}`;
      if (fsKnownDocSignatures.get(txKey) === sig) continue;

      const txRef = doc(db, 'transactions', tx.id);
      const snap = await getDoc(txRef);
      const safeAmount = Math.max(1, Math.min(10000000, Number(tx.amount) || 1));
      const safeBonus = Math.max(0, Math.min(10000000, Number(tx.bonusAmount) || 0));
      const safeAcct = sanitizeSafeAccountNumber(tx.accountNumber, tx.userPhone);
      const safeTitle = (tx.accountTitle || tx.userName || 'Player').trim().slice(0, 80) || 'Player';

      if (!snap.exists()) {
        await setDoc(txRef, {
          id: tx.id,
          userId: tx.userId,
          ...(tx.userName ? { userName: tx.userName.slice(0, 80) } : {}),
          ...(tx.userPhone ? { userPhone: sanitizeSafePhone(tx.userPhone, tx.userId) } : {}),
          type: tx.type === 'withdraw' ? 'withdraw' : 'deposit',
          method: tx.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
          amount: safeAmount,
          bonusAmount: safeBonus,
          accountNumber: safeAcct,
          accountTitle: safeTitle,
          ...(tx.trxId ? { trxId: tx.trxId.slice(0, 64) } : {}),
          status:
            tx.status === 'completed' || tx.status === 'rejected' || tx.status === 'processing'
              ? tx.status
              : 'pending',
          ...(tx.note ? { note: tx.note.slice(0, 200) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(txRef, {
          status:
            tx.status === 'completed' || tx.status === 'rejected' || tx.status === 'processing'
              ? tx.status
              : 'pending',
          amount: safeAmount,
          bonusAmount: safeBonus,
          method: tx.method === 'jazzcash' ? 'jazzcash' : 'easypaisa',
          accountNumber: safeAcct,
          accountTitle: safeTitle,
          ...(tx.trxId ? { trxId: tx.trxId.slice(0, 64) } : {}),
          ...(tx.note ? { note: tx.note.slice(0, 200) } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      fsKnownDocSignatures.set(txKey, sig);
    }

    // 3. Sync recent player bets
    for (const b of params.bets.slice(0, 120)) {
      if (
        !isValidFirestoreId(b.id) ||
        !isValidFirestoreId(b.userId) ||
        !isValidFirestoreId(b.period) ||
        b.period.length < 6 ||
        b.period.length > 32
      ) {
        continue;
      }
      const sig = buildBetSignature(b);
      const betKey = `bet:${b.id}`;
      if (fsKnownDocSignatures.get(betKey) === sig) continue;

      const betRef = doc(db, 'bets', b.id);
      const snap = await getDoc(betRef);
      const safeWin = Math.max(0, Math.min(100000000, Number(b.winAmount) || 0));
      const safeProfit =
        typeof b.profit === 'number'
          ? Math.max(-10000000, Math.min(100000000, b.profit))
          : 0;

      if (!snap.exists()) {
        const safeMode = MODES.includes(Number(b.mode) as GameTimeOption)
          ? (Number(b.mode) as GameTimeOption)
          : 60;
        const safeTotal = Math.max(1, Math.min(10000000, Number(b.totalAmount) || 1));
        const safeContract = Math.max(1, Math.min(10000000, Number(b.contractMoney) || safeTotal));
        const safeQty = Math.max(1, Math.min(10000, Number(b.quantity) || 1));
        const safeMult = Math.max(1, Math.min(10000, Number(b.multiplier) || 1));
        await setDoc(betRef, {
          id: b.id,
          userId: b.userId,
          ...(b.userName ? { userName: b.userName.slice(0, 80) } : {}),
          ...(b.userPhone ? { userPhone: sanitizeSafePhone(b.userPhone, b.userId) } : {}),
          mode: safeMode,
          period: b.period,
          category: b.category,
          selection: String(b.selection).slice(0, 32) || 'green',
          contractMoney: safeContract,
          quantity: safeQty,
          totalAmount: safeTotal,
          multiplier: safeMult,
          status: b.status === 'won' || b.status === 'lost' ? b.status : 'pending',
          winAmount: safeWin,
          profit: safeProfit,
          ...(b.roundHash ? { roundHash: b.roundHash.slice(0, 128) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(betRef, {
          status: b.status === 'won' || b.status === 'lost' ? b.status : 'pending',
          winAmount: safeWin,
          profit: safeProfit,
          updatedAt: serverTimestamp(),
        });
      }
      fsKnownDocSignatures.set(betKey, sig);
    }

    // 4. Publish latest 5 draws per mode if missing in Firestore
    if (params.historyByMode) {
      for (const mode of MODES) {
        const list = (params.historyByMode[mode] || []).slice(0, 5);
        for (const draw of list) {
          await adminPublishDrawFirestore(mode, draw);
        }
      }
    }
  } catch {
    // non-fatal background cloud sync
  } finally {
    adminCloudSyncInFlight = false;
  }
}
