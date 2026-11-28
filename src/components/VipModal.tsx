import React from 'react';
import { X, Crown, ArrowUpRight, Check, Lock, Zap } from 'lucide-react';
import { AppTheme, RegisteredUser } from '../types/game';
import { VIP_TIERS, getVipProgress } from '../utils/vip';
import { VipBadge } from './VipBadge';
import { soundManager } from '../utils/audio';

interface VipModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: RegisteredUser | null;
  vipXp: number;
  equippedBadgeLevel: number;
  onEquipBadge: (level: number) => void;
  onOpenWithdraw: () => void;
  language: 'ur' | 'en';
  theme?: AppTheme;
}

export const VipModal: React.FC<VipModalProps> = ({
  isOpen,
  onClose,
  user,
  vipXp,
  equippedBadgeLevel,
  onEquipBadge,
  onOpenWithdraw,
  language,
  theme = 'blue',
}) => {
  if (!isOpen) return null;

  const isBlue = theme === 'blue';
  const progress = getVipProgress(vipXp);
  const { currentTier, nextTier, progressPercent, remainingXpToNext } = progress;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div
          className={`text-white px-5 py-3.5 flex items-center justify-between ${
            isBlue
              ? 'bg-gradient-to-r from-slate-900 via-blue-900 to-indigo-900'
              : 'bg-gradient-to-r from-slate-900 via-emerald-900 to-teal-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center">
              <Crown className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="font-bold text-base leading-tight">
                {language === 'ur' ? 'VIP کلب اور پروفائل بیجز' : 'VIP Progression & Badges'}
              </h3>
              <p className="text-[11px] text-white/75">
                {language === 'ur'
                  ? 'بیٹنگ سے XP کمائیں، وڈرا کی حد اور بیجز ان لاک کریں'
                  : 'Bet to earn XP, raise withdrawal limits & unlock badges'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playClick();
              onClose();
            }}
            className="p-1.5 rounded-full hover:bg-white/20 transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center"
            aria-label="Close"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 overflow-y-auto space-y-5 bg-slate-50">
          {/* Player VIP Profile Hero Card */}
          <div
            className="rounded-2xl p-4 text-white shadow-lg relative overflow-hidden"
            style={{
              background: `linear-gradient(135deg, ${currentTier.gradientFrom}, ${currentTier.gradientTo})`,
            }}
          >
            <div className="flex items-center gap-3.5">
              <VipBadge level={equippedBadgeLevel} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white/90">
                  <span>VIP {currentTier.level}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">
                    {language === 'ur' ? currentTier.nameUr : currentTier.name}
                  </span>
                </div>
                <h4 className="text-lg font-black truncate mt-0.5">
                  {user?.fullName || 'Muna Player'}
                </h4>
                <div className="text-[11px] text-white/85 font-mono tabular-nums mt-0.5 flex items-center gap-2 flex-wrap">
                  <span>{progress.xp.toLocaleString()} XP</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {language === 'ur'
                      ? `وڈرا حد: Rs ${currentTier.maxWithdraw.toLocaleString()}`
                      : `Max Withdraw: Rs ${currentTier.maxWithdraw.toLocaleString()}`}
                  </span>
                </div>
              </div>
            </div>

            {/* XP Progress Bar */}
            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-white/95 tabular-nums">
                <span>
                  {nextTier
                    ? language === 'ur'
                      ? `اگلا لیول: VIP ${nextTier.level} (${nextTier.nameUr})`
                      : `Next: VIP ${nextTier.level} (${nextTier.name})`
                    : language === 'ur'
                    ? 'زیادہ سے زیادہ VIP لیول مکمل!'
                    : 'Maximum VIP Level Reached'}
                </span>
                <span>{Math.round(progressPercent)}%</span>
              </div>
              <div className="w-full h-2.5 bg-black/30 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-300 rounded-full transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-white/85 font-mono tabular-nums">
                <span>
                  {nextTier
                    ? language === 'ur'
                      ? `مزید ${remainingXpToNext.toLocaleString()} XP درکار (Rs ${remainingXpToNext.toLocaleString()} بیٹ)`
                      : `${remainingXpToNext.toLocaleString()} XP needed to unlock Rs ${nextTier.maxWithdraw.toLocaleString()} limit`
                    : language === 'ur'
                    ? 'تمام پروفائل بیجز اور زیادہ سے زیادہ حد ان لاک ہیں'
                    : 'All exclusive profile badges & max limits unlocked'}
                </span>
              </div>
            </div>
          </div>

          {/* How XP Works */}
          <div className="bg-white rounded-2xl p-3 border border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                <Zap className="w-4 h-4" />
              </div>
              <div className="text-xs leading-snug">
                <div className="font-bold text-slate-900">
                  {language === 'ur' ? 'XP حاصل کرنے کا طریقہ' : 'How to Earn VIP XP'}
                </div>
                <div className="text-[11px] text-slate-600">
                  {language === 'ur'
                    ? 'ہر Rs 1 کی بیٹ پر +1 XP ملتا ہے (جیتیں یا ہاریں)۔'
                    : 'Every Rs 1 wagered across any WinGo round earns +1 XP.'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                soundManager.playClick();
                onClose();
                onOpenWithdraw();
              }}
              className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shrink-0 flex items-center gap-1 cursor-pointer min-h-[38px]"
            >
              <span>{language === 'ur' ? 'وڈرا' : 'Withdraw'}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Exclusive Profile Badges Selector */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                {language === 'ur' ? 'خصوصی پروفائل بیجز' : 'Exclusive Profile Badges'}
              </h4>
              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                {currentTier.level + 1} / {VIP_TIERS.length}{' '}
                {language === 'ur' ? 'ان لاک' : 'Unlocked'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {VIP_TIERS.map((tier) => {
                const isUnlocked = progress.xp >= tier.minXp;
                const isEquipped = equippedBadgeLevel === tier.level;
                return (
                  <button
                    key={tier.level}
                    type="button"
                    disabled={!isUnlocked}
                    onClick={() => {
                      if (!isUnlocked) return;
                      soundManager.playClick();
                      onEquipBadge(tier.level);
                    }}
                    className={`p-3 rounded-2xl border text-left transition-all flex items-center gap-2.5 min-h-[64px] ${
                      isEquipped
                        ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-400/50 shadow-xs cursor-pointer'
                        : isUnlocked
                        ? 'bg-white border-slate-200 hover:border-slate-300 cursor-pointer'
                        : 'bg-slate-100/80 border-slate-200/80 opacity-75 cursor-not-allowed'
                    }`}
                  >
                    <VipBadge level={tier.level} size="md" locked={!isUnlocked} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] font-bold text-slate-500 uppercase">
                        VIP {tier.level}
                      </div>
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {language === 'ur' ? tier.badgeTitleUr : tier.badgeTitle}
                      </div>
                      <div className="text-[10px] mt-0.5 font-semibold">
                        {isEquipped ? (
                          <span className="text-amber-700 inline-flex items-center gap-0.5">
                            <Check className="w-3 h-3" />
                            {language === 'ur' ? 'پروفائل پر لگا ہے' : 'Equipped'}
                          </span>
                        ) : isUnlocked ? (
                          <span className="text-emerald-700">
                            {language === 'ur' ? 'لگانے کے لیے کلک کریں' : 'Tap to equip'}
                          </span>
                        ) : (
                          <span className="text-slate-500 inline-flex items-center gap-0.5 font-mono tabular-nums">
                            <Lock className="w-2.5 h-2.5" />
                            {tier.minXp.toLocaleString()} XP
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tier Withdrawal Limits Table */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide px-1">
              {language === 'ur'
                ? 'VIP لیولز اور وڈرا کی حد'
                : 'VIP Tiers & Withdrawal Limits'}
            </h4>
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
              {VIP_TIERS.map((tier) => {
                const isCurrent = currentTier.level === tier.level;
                const isUnlocked = progress.xp >= tier.minXp;
                return (
                  <div
                    key={tier.level}
                    className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                      isCurrent ? 'bg-blue-50/80' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <VipBadge level={tier.level} size="xs" locked={!isUnlocked} />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <span>VIP {tier.level}</span>
                          <span className="text-slate-400">·</span>
                          <span className="truncate">
                            {language === 'ur' ? tier.nameUr : tier.name}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                          {tier.minXp.toLocaleString()} XP {language === 'ur' ? 'مطلوب' : 'required'}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className="text-xs font-black text-emerald-700">
                        Rs {tier.maxWithdraw.toLocaleString()}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {isCurrent
                          ? language === 'ur'
                            ? 'موجودہ حد'
                            : 'Current Limit'
                          : isUnlocked
                          ? language === 'ur'
                            ? 'ان لاک'
                            : 'Unlocked'
                          : language === 'ur'
                          ? 'مقفل'
                          : 'Locked'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
