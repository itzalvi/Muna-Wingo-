import type { PaymentTransaction, RegisteredUser, UserBet } from '../types/game';
import { getVipProgress } from './vip';

const STATIC_ACCOUNTS_KEY = 'muna_static_accounts_v1';
const STATIC_BLOCKED_KEY = 'muna_static_blocked_phones_v1';
const LOCAL_TXS_KEY = 'aloye_wingo_transactions';
const LOCAL_BETS_KEY = 'aloye_wingo_bets';

interface StoredStaticAccount {
  id: string;
  fullName: string;
  phone: string;
  canonPhone: string;
  passwordHash: string;
  salt: string;
  inviteCode?: string;
  balance: number;
  balanceUpdatedAt: number;
  referralEarnings: number;
  vipXp: number;
  equippedBadgeLevel: number;
  createdAt: number;
}

export function getApiUrl(path: string): string {
  const base = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '');
  if (!base) return path;
  return path.startsWith('/') ? `${base}${path}` : `${base}/${path}`;
}

const KNOWN_EXPRESS_404_ERRORS = new Set([
  'NO_ACCOUNT',
  'COLD_CONTAINER',
  'User not found',
  'Transaction not found',
  'Not found',
]);

export function isStaticMissingApiResponse(res: Response, parsedJson: unknown): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (res.status === 405) return true;
  if (res.status === 404) {
    if (ct.includes('application/json') && parsedJson && typeof parsedJson === 'object') {
      const obj = parsedJson as Record<string, unknown>;
      if (obj.coldStart === true || obj.deleted === true || obj.blocked === true) {
        return false;
      }
      if (typeof obj.error === 'string' && KNOWN_EXPRESS_404_ERRORS.has(obj.error)) {
        return false;
      }
    }
    return true;
  }
  if (!ct.includes('application/json')) return true;
  if (parsedJson && typeof parsedJson === 'object') {
    const errVal = (parsedJson as Record<string, unknown>).error;
    if (errVal === 'API route not found') return true;
  }
  return false;
}

export function normalizePhoneKey(raw?: string): string {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

export function canonicalPhoneKey(raw?: string): string {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = digits.slice(4);
  else if (digits.startsWith('92') && digits.length >= 12) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith('3')) digits = '0' + digits;
  return digits;
}

async function hashPasswordWithSalt(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback for environments without crypto.subtle
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

function readStaticAccounts(): StoredStaticAccount[] {
  try {
    const raw = localStorage.getItem(STATIC_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStaticAccounts(accounts: StoredStaticAccount[]): void {
  try {
    localStorage.setItem(STATIC_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage quota errors
  }
}

export function readStaticBlockedPhones(): string[] {
  try {
    const raw = localStorage.getItem(STATIC_BLOCKED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeStaticBlockedPhones(phones: string[]): void {
  try {
    localStorage.setItem(STATIC_BLOCKED_KEY, JSON.stringify(phones));
  } catch {
    // ignore
  }
}

function isPhoneBlocked(accountsPhone: string): boolean {
  const clean = normalizePhoneKey(accountsPhone);
  const canon = canonicalPhoneKey(accountsPhone);
  return readStaticBlockedPhones().some((b) => {
    const bc = normalizePhoneKey(b);
    const bcanon = canonicalPhoneKey(b);
    return (clean && bc === clean) || (canon && bcanon === canon);
  });
}

function toRegisteredUser(acc: StoredStaticAccount, accounts: StoredStaticAccount[]): RegisteredUser {
  const vip = getVipProgress(acc.vipXp || 0);
  const invitedCount = accounts.filter((other) => {
    if (other.id === acc.id || !other.inviteCode) return false;
    const code = other.inviteCode.trim();
    const codeCanon = canonicalPhoneKey(code);
    return (
      code.toUpperCase() === acc.id.toUpperCase() ||
      (codeCanon && codeCanon === acc.canonPhone)
    );
  }).length;

  return {
    id: acc.id,
    fullName: acc.fullName,
    phone: acc.phone,
    authProvider: 'mobile',
    inviteCode: acc.inviteCode,
    balance: acc.balance,
    balanceUpdatedAt: acc.balanceUpdatedAt,
    referralEarnings: acc.referralEarnings,
    invitedCount,
    vipXp: acc.vipXp || 0,
    vipLevel: vip.currentTier.level,
    equippedBadgeLevel: acc.equippedBadgeLevel ?? vip.currentTier.level,
    maxWithdrawLimit: vip.currentTier.maxWithdraw,
    createdAt: acc.createdAt,
  };
}

function readLocalTransactions(): PaymentTransaction[] {
  try {
    const raw = localStorage.getItem(LOCAL_TXS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalTransactions(txs: PaymentTransaction[]): void {
  try {
    localStorage.setItem(LOCAL_TXS_KEY, JSON.stringify(txs.slice(0, 300)));
  } catch {
    // ignore
  }
}

function readLocalBets(): UserBet[] {
  try {
    const raw = localStorage.getItem(LOCAL_BETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function staticSignup(params: {
  fullName: string;
  phone: string;
  password: string;
  inviteCode?: string;
}): Promise<
  | { ok: true; user: RegisteredUser; balance: number; balanceUpdatedAt: number; referralEarnings: number; invitedCount: number; transactions: PaymentTransaction[]; bets: UserBet[] }
  | { ok: false; blocked?: boolean; duplicate?: boolean; error?: string }
> {
  const cleanPhone = normalizePhoneKey(params.phone);
  const canon = canonicalPhoneKey(cleanPhone);
  if (!cleanPhone || canon.length < 10) {
    return { ok: false, error: 'Please enter a valid mobile number.' };
  }
  if (isPhoneBlocked(cleanPhone)) {
    return { ok: false, blocked: true };
  }

  const accounts = readStaticAccounts();
  const exists = accounts.some(
    (a) => a.canonPhone === canon || normalizePhoneKey(a.phone) === cleanPhone
  );
  if (exists) {
    return { ok: false, duplicate: true };
  }

  const now = Date.now();
  const salt = `${now}-${Math.random().toString(36).slice(2, 10)}`;
  const passwordHash = await hashPasswordWithSalt(params.password, salt);
  const id = `USR-${Math.floor(10000000 + Math.random() * 90000000)}`;
  const cleanInvite = params.inviteCode?.trim() || undefined;

  if (cleanInvite) {
    const invCanon = canonicalPhoneKey(cleanInvite);
    const inviter = accounts.find(
      (a) =>
        a.id.toUpperCase() === cleanInvite.toUpperCase() ||
        (invCanon && a.canonPhone === invCanon)
    );
    if (inviter) {
      inviter.referralEarnings = Math.round(((inviter.referralEarnings || 0) + 100) * 100) / 100;
      inviter.balance = Math.round(((inviter.balance || 0) + 100) * 100) / 100;
      inviter.balanceUpdatedAt = now;
    }
  }

  const newAccount: StoredStaticAccount = {
    id,
    fullName: params.fullName.trim(),
    phone: cleanPhone,
    canonPhone: canon,
    passwordHash,
    salt,
    inviteCode: cleanInvite,
    balance: 10,
    balanceUpdatedAt: now,
    referralEarnings: 0,
    vipXp: 0,
    equippedBadgeLevel: 0,
    createdAt: now,
  };

  const nextAccounts = [newAccount, ...accounts];
  writeStaticAccounts(nextAccounts);
  const user = toRegisteredUser(newAccount, nextAccounts);

  return {
    ok: true,
    user,
    balance: newAccount.balance,
    balanceUpdatedAt: newAccount.balanceUpdatedAt,
    referralEarnings: 0,
    invitedCount: 0,
    transactions: [],
    bets: [],
  };
}

export async function staticSignin(params: {
  phone: string;
  password: string;
}): Promise<
  | { ok: true; user: RegisteredUser; balance: number; balanceUpdatedAt: number; referralEarnings: number; invitedCount: number; transactions: PaymentTransaction[]; bets: UserBet[] }
  | { ok: false; blocked?: boolean; notFound?: boolean; invalidPassword?: boolean }
> {
  const cleanPhone = normalizePhoneKey(params.phone);
  const canon = canonicalPhoneKey(cleanPhone);
  if (isPhoneBlocked(cleanPhone)) {
    return { ok: false, blocked: true };
  }

  const accounts = readStaticAccounts();
  const acc = accounts.find(
    (a) => a.canonPhone === canon || normalizePhoneKey(a.phone) === cleanPhone
  );
  if (!acc) {
    return { ok: false, notFound: true };
  }

  const candidateHash = await hashPasswordWithSalt(params.password, acc.salt);
  if (candidateHash !== acc.passwordHash) {
    return { ok: false, invalidPassword: true };
  }

  const user = toRegisteredUser(acc, accounts);
  const allTxs = readLocalTransactions();
  const userTxs = allTxs.filter(
    (t) =>
      t.userId === acc.id ||
      (t.userPhone && canonicalPhoneKey(t.userPhone) === acc.canonPhone)
  );
  const allBets = readLocalBets();
  const userBets = allBets.filter(
    (b) =>
      b.userId === acc.id ||
      (b.userPhone && canonicalPhoneKey(b.userPhone) === acc.canonPhone)
  );

  return {
    ok: true,
    user,
    balance: acc.balance,
    balanceUpdatedAt: acc.balanceUpdatedAt,
    referralEarnings: acc.referralEarnings || 0,
    invitedCount: user.invitedCount || 0,
    transactions: userTxs,
    bets: userBets,
  };
}

export function getStaticUserById(userId: string): RegisteredUser | null {
  const accounts = readStaticAccounts();
  const acc = accounts.find((a) => a.id === userId);
  if (!acc) return null;
  return toRegisteredUser(acc, accounts);
}

export function getStaticAdminSnapshotData(): {
  users: RegisteredUser[];
  transactions: PaymentTransaction[];
  blockedPhones: string[];
} {
  const accounts = readStaticAccounts();
  const users = accounts.map((acc) => toRegisteredUser(acc, accounts));
  const transactions = readLocalTransactions();
  const blockedPhones = readStaticBlockedPhones();
  return { users, transactions, blockedPhones };
}

export function syncStaticUserState(
  userId: string,
  patch: Partial<{ balance: number; vipXp: number; equippedBadgeLevel: number; fullName: string }>
): void {
  const accounts = readStaticAccounts();
  const idx = accounts.findIndex((a) => a.id === userId);
  if (idx === -1) return;
  const cur = accounts[idx];
  accounts[idx] = {
    ...cur,
    ...(typeof patch.balance === 'number'
      ? { balance: Math.max(0, Math.round(patch.balance * 100) / 100), balanceUpdatedAt: Date.now() }
      : {}),
    ...(typeof patch.vipXp === 'number' ? { vipXp: Math.max(0, patch.vipXp) } : {}),
    ...(typeof patch.equippedBadgeLevel === 'number'
      ? { equippedBadgeLevel: patch.equippedBadgeLevel }
      : {}),
    ...(typeof patch.fullName === 'string' && patch.fullName.trim()
      ? { fullName: patch.fullName.trim() }
      : {}),
  };
  writeStaticAccounts(accounts);
}

export function saveStaticTransaction(
  tx: PaymentTransaction,
  balanceOverride?: number
): PaymentTransaction {
  const existing = readLocalTransactions();
  const next = [tx, ...existing.filter((t) => t.id !== tx.id)];
  writeLocalTransactions(next);
  if (tx.userId && typeof balanceOverride === 'number') {
    syncStaticUserState(tx.userId, { balance: balanceOverride });
  }
  return tx;
}

export function adminUpdateStaticTransactionStatus(
  txId: string,
  status: 'completed' | 'rejected'
): { updatedTx: PaymentTransaction | null; newBalance?: number } {
  const txs = readLocalTransactions();
  const idx = txs.findIndex((t) => t.id === txId);
  if (idx === -1) return { updatedTx: null };

  const prevTx = txs[idx];
  const updatedTx: PaymentTransaction = { ...prevTx, status };
  txs[idx] = updatedTx;
  writeLocalTransactions(txs);

  let newBalance: number | undefined;
  if (prevTx.userId) {
    const accounts = readStaticAccounts();
    const uIdx = accounts.findIndex((a) => a.id === prevTx.userId);
    if (uIdx !== -1) {
      let curBal = accounts[uIdx].balance || 0;
      if (prevTx.type === 'deposit' && status === 'completed' && prevTx.status !== 'completed') {
        curBal += prevTx.amount + (prevTx.bonusAmount || 0);
      } else if (prevTx.type === 'deposit' && status === 'rejected' && prevTx.status === 'completed') {
        curBal = Math.max(0, curBal - (prevTx.amount + (prevTx.bonusAmount || 0)));
      } else if (prevTx.type === 'withdraw' && status === 'rejected' && prevTx.status !== 'rejected') {
        curBal += prevTx.amount;
      } else if (prevTx.type === 'withdraw' && status === 'completed' && prevTx.status === 'rejected') {
        curBal = Math.max(0, curBal - prevTx.amount);
      }
      newBalance = Math.max(0, Math.round(curBal * 100) / 100);
      accounts[uIdx].balance = newBalance;
      accounts[uIdx].balanceUpdatedAt = Date.now();
      writeStaticAccounts(accounts);
    }
  }
  return { updatedTx, newBalance };
}

export function adminMutateStaticUserBalance(
  userId: string,
  action: 'set' | 'add' | 'deduct' | 'reset',
  amount: number
): number | null {
  const accounts = readStaticAccounts();
  const idx = accounts.findIndex((a) => a.id === userId);
  if (idx === -1) return null;
  const cur = accounts[idx].balance || 0;
  const next =
    action === 'reset'
      ? 0
      : action === 'add'
      ? Math.max(0, Math.round((cur + amount) * 100) / 100)
      : action === 'deduct'
      ? Math.max(0, Math.round((cur - amount) * 100) / 100)
      : Math.max(0, Math.round(amount * 100) / 100);
  accounts[idx].balance = next;
  accounts[idx].balanceUpdatedAt = Date.now();
  writeStaticAccounts(accounts);
  return next;
}

export function adminDeleteStaticUser(userId: string, phone?: string): void {
  const accounts = readStaticAccounts();
  const target = accounts.find((a) => a.id === userId);
  const nextAccounts = accounts.filter((a) => a.id !== userId);
  writeStaticAccounts(nextAccounts);

  const phoneToBlock = phone || target?.phone;
  if (phoneToBlock) {
    const clean = normalizePhoneKey(phoneToBlock);
    const blocked = readStaticBlockedPhones();
    if (clean && !blocked.includes(clean)) {
      writeStaticBlockedPhones([clean, ...blocked]);
    }
  }
}

export function adminUnblockStaticPhone(phone: string): void {
  const clean = normalizePhoneKey(phone);
  const canon = canonicalPhoneKey(phone);
  const next = readStaticBlockedPhones().filter(
    (b) => normalizePhoneKey(b) !== clean && canonicalPhoneKey(b) !== canon
  );
  writeStaticBlockedPhones(next);
}
