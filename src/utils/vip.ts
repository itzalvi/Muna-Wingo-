import { RegisteredUser, UserBet, VipTier } from '../types/game';

// 1 PKR wagered = 1 VIP Experience Point (XP)
export const VIP_XP_PER_PKR = 1;

export const VIP_TIERS: VipTier[] = [
  {
    level: 0,
    name: 'Bronze Starter',
    nameUr: 'کانسی اسٹارٹر',
    minXp: 0,
    maxWithdraw: 10000,
    badgeTitle: 'Starter Crest',
    badgeTitleUr: 'اسٹارٹر بیج',
    gradientFrom: '#78716c',
    gradientTo: '#44403c',
    borderColor: '#a8a29e',
    textColor: '#f5f5f4',
  },
  {
    level: 1,
    name: 'Silver Striker',
    nameUr: 'سلور اسٹرائیکر',
    minXp: 500,
    maxWithdraw: 25000,
    badgeTitle: 'Silver Blade',
    badgeTitleUr: 'سلور بلیڈ',
    gradientFrom: '#94a3b8',
    gradientTo: '#475569',
    borderColor: '#cbd5e1',
    textColor: '#f8fafc',
  },
  {
    level: 2,
    name: 'Gold Challenger',
    nameUr: 'گولڈ چیلنجر',
    minXp: 2500,
    maxWithdraw: 50000,
    badgeTitle: 'Golden Crown',
    badgeTitleUr: 'سنہری تاج',
    gradientFrom: '#f59e0b',
    gradientTo: '#b45309',
    borderColor: '#fde68a',
    textColor: '#fffbeb',
  },
  {
    level: 3,
    name: 'Platinum Ace',
    nameUr: 'پلاٹینم ایس',
    minXp: 10000,
    maxWithdraw: 100000,
    badgeTitle: 'Platinum Star',
    badgeTitleUr: 'پلاٹینم اسٹار',
    gradientFrom: '#38bdf8',
    gradientTo: '#0369a1',
    borderColor: '#bae6fd',
    textColor: '#f0f9ff',
  },
  {
    level: 4,
    name: 'Emerald Master',
    nameUr: 'زمرد ماسٹر',
    minXp: 25000,
    maxWithdraw: 200000,
    badgeTitle: 'Emerald Shield',
    badgeTitleUr: 'زمرد ڈھال',
    gradientFrom: '#10b981',
    gradientTo: '#047857',
    borderColor: '#a7f3d0',
    textColor: '#ecfdf5',
  },
  {
    level: 5,
    name: 'Diamond Elite',
    nameUr: 'ڈائمنڈ ایلیٹ',
    minXp: 75000,
    maxWithdraw: 350000,
    badgeTitle: 'Diamond Prism',
    badgeTitleUr: 'ڈائمنڈ پرزم',
    gradientFrom: '#818cf8',
    gradientTo: '#4338ca',
    borderColor: '#c7d2fe',
    textColor: '#eef2ff',
  },
  {
    level: 6,
    name: 'Royal Legend',
    nameUr: 'شاہی لیجنڈ',
    minXp: 200000,
    maxWithdraw: 500000,
    badgeTitle: 'Imperial Crest',
    badgeTitleUr: 'شاہی نشان',
    gradientFrom: '#fb7185',
    gradientTo: '#9f1239',
    borderColor: '#fecdd3',
    textColor: '#fff1f2',
  },
];

export interface VipProgressSummary {
  xp: number;
  currentTier: VipTier;
  nextTier: VipTier | null;
  xpIntoTier: number;
  xpNeededForNext: number;
  remainingXpToNext: number;
  progressPercent: number;
}

export function getVipTierForXp(rawXp: number): VipTier {
  const xp = Math.max(0, Math.floor(Number(rawXp) || 0));
  let matched = VIP_TIERS[0];
  for (const tier of VIP_TIERS) {
    if (xp >= tier.minXp) {
      matched = tier;
    }
  }
  return matched;
}

export function getVipTierByLevel(level: number): VipTier {
  return VIP_TIERS.find((t) => t.level === level) || VIP_TIERS[0];
}

export function getVipProgress(rawXp: number): VipProgressSummary {
  const xp = Math.max(0, Math.round((Number(rawXp) || 0) * 100) / 100);
  const currentTier = getVipTierForXp(xp);
  const nextTier = VIP_TIERS.find((t) => t.level === currentTier.level + 1) || null;

  if (!nextTier) {
    return {
      xp,
      currentTier,
      nextTier: null,
      xpIntoTier: xp - currentTier.minXp,
      xpNeededForNext: 0,
      remainingXpToNext: 0,
      progressPercent: 100,
    };
  }

  const span = Math.max(1, nextTier.minXp - currentTier.minXp);
  const xpIntoTier = Math.max(0, xp - currentTier.minXp);
  const remainingXpToNext = Math.max(0, Math.ceil(nextTier.minXp - xp));
  const progressPercent = Math.min(100, Math.max(0, (xpIntoTier / span) * 100));

  return {
    xp,
    currentTier,
    nextTier,
    xpIntoTier,
    xpNeededForNext: span,
    remainingXpToNext,
    progressPercent,
  };
}

export function resolveUserVipXp(
  user: RegisteredUser | null | undefined,
  userBets: UserBet[] = []
): number {
  const serverXp = Number(user?.vipXp) || 0;
  const userTotalBet = Number(user?.totalBet) || 0;
  const betsSum = userBets.reduce((sum, b) => sum + (Number(b.totalAmount) || 0), 0);
  return Math.round(Math.max(serverXp, userTotalBet, betsSum) * 100) / 100;
}

export function resolveEquippedBadgeLevel(
  user: RegisteredUser | null | undefined,
  unlockedLevel: number
): number {
  if (typeof user?.equippedBadgeLevel === 'number' && Number.isFinite(user.equippedBadgeLevel)) {
    return Math.max(0, Math.min(unlockedLevel, Math.floor(user.equippedBadgeLevel)));
  }
  return unlockedLevel;
}
