import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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
        const adminSnap = await getDoc(doc(db, 'admins', fbUser.uid));
        if (!adminSnap.exists()) {
          await setDoc(doc(db, 'admins', fbUser.uid), {
            uid: fbUser.uid,
            email: fbUser.email || '',
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, adminPath);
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

export async function adminApproveTransactionFirestore(
  tx: PaymentTransaction
): Promise<void> {
  const txRef = doc(db, 'transactions', tx.id);
  const txSnap = await getDoc(txRef);
  if (!txSnap.exists()) return;

  const batch = writeBatch(db);
  if (tx.userId) {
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
    }
  }
  batch.update(txRef, {
    status: 'completed',
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `transactions/${tx.id}`);
  }
}

export async function adminRejectTransactionFirestore(
  tx: PaymentTransaction
): Promise<void> {
  const txRef = doc(db, 'transactions', tx.id);
  const txSnap = await getDoc(txRef);
  if (!txSnap.exists()) return;

  const batch = writeBatch(db);
  if (tx.userId) {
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
    }
  }
  batch.update(txRef, {
    status: 'rejected',
    updatedAt: serverTimestamp(),
  });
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
  amount: number
): Promise<void> {
  const userRef = doc(db, 'users', userId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) return;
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
  const path = `game_modes/${mode}/draws/${result.period}`;
  try {
    const drawRef = doc(db, 'game_modes', String(mode), 'draws', result.period);
    const existing = await getDoc(drawRef);
    if (existing.exists()) return;
    const primaryColor = result.colors.includes('green') ? 'green' : 'red';
    const hasViolet = result.colors.includes('violet');
    await setDoc(drawRef, {
      period: result.period,
      number: result.number,
      bigSmall: result.bigSmall,
      primaryColor,
      hasViolet,
      ...(result.commitHash ? { commitHash: result.commitHash } : {}),
      ...(result.serverSeed ? { serverSeed: result.serverSeed } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}
