import React, { useState, useEffect } from 'react';
import {
  X,
  User,
  Phone,
  Lock,
  Eye,
  EyeOff,
  Gift,
  Copy,
  Check,
  Save,
  ShieldCheck,
  LogOut,
  Crown,
  AlertCircle
} from 'lucide-react';
import { AppTheme, RegisteredUser } from '../types/game';
import { soundManager } from '../utils/audio';
import { getVipProgress, resolveEquippedBadgeLevel } from '../utils/vip';
import { VipBadge } from './VipBadge';
import { getApiUrl } from '../utils/staticFallbackStore';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: RegisteredUser;
  balance: number;
  vipXp: number;
  sessionPassword?: string;
  onProfileUpdated: (updatedUser: RegisteredUser, newPassword?: string) => void;
  onOpenVip: () => void;
  onLogout: () => void;
  language: 'ur' | 'en';
  theme?: AppTheme;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  onClose,
  user,
  balance,
  vipXp,
  sessionPassword = '',
  onProfileUpdated,
  onOpenVip,
  onLogout,
  language,
  theme = 'blue',
}) => {
  const isBlue = theme === 'blue';
  const [fullName, setFullName] = useState<string>(user.fullName || '');
  const [inviteCode, setInviteCode] = useState<string>(user.inviteCode || '');
  const [showCurrentPassword, setShowCurrentPassword] = useState<boolean>(false);
  const [newPassword, setNewPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showNewPassword, setShowNewPassword] = useState<boolean>(false);
  const [copiedField, setCopiedField] = useState<'phone' | 'ownCode' | 'userId' | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setFullName(user.fullName || '');
      setInviteCode(user.inviteCode || '');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setError(null);
      setSuccessMsg(null);
    }
  }, [isOpen, user.fullName, user.inviteCode]);

  if (!isOpen) return null;

  const vip = getVipProgress(vipXp);
  const badgeLevel = resolveEquippedBadgeLevel(user, vip.currentTier.level);
  const ownInviteCode = (user.phone || user.id).trim();
  const joinedText = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Active';

  const safeCopy = (value: string, field: 'phone' | 'ownCode' | 'userId') => {
    soundManager.playClick();
    try {
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(value).catch(() => {});
      }
    } catch {
      // ignore clipboard restrictions
    }
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setError(
        language === 'ur'
          ? 'پورا نام کم از کم 2 حروف کا ہونا ضروری ہے'
          : 'Full Name must be at least 2 characters'
      );
      return;
    }

    if (newPassword || confirmPassword) {
      if (newPassword.length < 4) {
        setError(
          language === 'ur'
            ? 'نیا پاسورڈ کم از کم 4 حروف یا ہندسوں کا ہونا ضروری ہے'
            : 'New password must be at least 4 characters long'
        );
        return;
      }
      if (newPassword !== confirmPassword) {
        setError(
          language === 'ur'
            ? 'دونوں پاسورڈ آپس میں میل نہیں کھاتے'
            : 'New password and Confirm Password do not match'
        );
        return;
      }
    }

    setIsSaving(true);
    try {
      let sessionToken = '';
      try {
        sessionToken = localStorage.getItem('muna_session_token') || '';
      } catch {
        sessionToken = '';
      }

      const res = await fetch(getApiUrl('/api/player/profile'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          sessionToken,
          fullName: trimmedName,
          newPassword: newPassword || undefined,
          inviteCode: !user.inviteCode && inviteCode.trim() ? inviteCode.trim() : undefined,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.user) {
        setError(
          data?.message ||
            data?.error ||
            (language === 'ur'
              ? 'پروفائل اپ ڈیٹ نہیں ہو سکی، براہ کرم دوبارہ کوشش کریں'
              : 'Could not update profile. Please try again.')
        );
        setIsSaving(false);
        return;
      }

      if (data.sessionToken) {
        try {
          localStorage.setItem('muna_session_token', String(data.sessionToken));
        } catch {
          // ignore
        }
      }
      if (data.balanceToken) {
        try {
          localStorage.setItem('muna_balance_token', String(data.balanceToken));
        } catch {
          // ignore
        }
      }

      soundManager.playCash();
      onProfileUpdated(data.user as RegisteredUser, newPassword || undefined);
      setNewPassword('');
      setConfirmPassword('');
      setSuccessMsg(
        language === 'ur'
          ? 'پروفائل اور اکاؤنٹ معلومات محفوظ ہو گئیں!'
          : 'Profile & account details updated!'
      );
    } catch {
      setError(
        language === 'ur'
          ? 'سرور سے رابطہ نہیں ہو سکا، براہ کرم دوبارہ کوشش کریں'
          : 'Network error. Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div
          className={`text-white px-5 py-4 flex items-center justify-between shrink-0 ${
            isBlue
              ? 'bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800'
              : 'bg-gradient-to-r from-emerald-700 via-teal-700 to-emerald-800'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <VipBadge level={badgeLevel} size="md" />
            <div className="min-w-0">
              <h3 className="font-bold text-base leading-tight truncate">{user.fullName}</h3>
              <p className="text-[11px] text-white/80 font-mono tabular-nums truncate">
                {user.phone} · VIP {vip.currentTier.level}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playClick();
              onClose();
            }}
            className="min-w-[40px] min-h-[40px] rounded-full hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 overflow-y-auto space-y-4 bg-slate-50">
          {/* Quick Account Summary Row */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">
                {language === 'ur' ? 'موجودہ بیلنس' : 'Wallet Balance'}
              </div>
              <div className="text-lg font-black text-slate-900 font-digital tabular-nums">
                Rs {balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                <span className="font-mono">ID: {user.id}</span>
                <button
                  type="button"
                  onClick={() => safeCopy(user.id, 'userId')}
                  className="text-blue-600 hover:text-blue-700 font-semibold cursor-pointer inline-flex items-center gap-0.5"
                >
                  {copiedField === 'userId' ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                soundManager.playClick();
                onClose();
                onOpenVip();
              }}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Crown className="w-4 h-4 text-amber-600" />
              <span>VIP {vip.currentTier.level}</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 bg-rose-50 text-rose-700 rounded-2xl border border-rose-200 text-xs font-semibold"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-center gap-2 p-3 bg-emerald-50 text-emerald-800 rounded-2xl border border-emerald-200 text-xs font-bold">
              <Check className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Sign-Up & Profile Registration Details Form */}
          <form
            onSubmit={handleSaveProfile}
            className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                {language === 'ur' ? 'اکاؤنٹ اور سائن اپ تفصیلات' : 'Account & Sign-Up Details'}
              </h4>
              <span className="text-[11px] text-slate-500">
                {language === 'ur' ? `شمولیت: ${joinedText}` : `Joined ${joinedText}`}
              </span>
            </div>

            {/* Full Name (Sign-up field 1) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                {language === 'ur' ? 'پورا نام (Full Name):' : 'Full Name:'}
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Ali Raza"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-50 focus:bg-white border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Mobile Number (Sign-up field 2) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                {language === 'ur' ? 'موبائل نمبر (Mobile Number):' : 'Mobile Number:'}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    readOnly
                    value={user.phone}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-mono tabular-nums text-slate-800 select-all focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => safeCopy(user.phone, 'phone')}
                  className="min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedField === 'phone' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedField === 'phone' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {/* Current / Session Password (Sign-up field 3) */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                {language === 'ur' ? 'موجودہ پاسورڈ (Password):' : 'Current Password:'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showCurrentPassword && sessionPassword ? 'text' : 'password'}
                  readOnly
                  value={sessionPassword || '••••••••'}
                  className="w-full min-h-[44px] pl-9 pr-11 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 focus:outline-none"
                />
                {sessionPassword && (
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                    aria-label={showCurrentPassword ? 'Hide password' : 'Show password'}
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                )}
              </div>
              {!sessionPassword && (
                <p className="text-[10px] text-slate-500 mt-1">
                  {language === 'ur'
                    ? 'سیکیورٹی کے لیے پاسورڈ محفوظ ہے — نیچے سے نیا پاسورڈ سیٹ کر سکتے ہیں'
                    : 'Encrypted on server. Set a new password below anytime.'}
                </p>
              )}
            </div>

            {/* Change Password & Confirm Password (Sign-up fields 3 & 4) */}
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  {language === 'ur'
                    ? 'نیا پاسورڈ تبدیل کریں (New Password - Optional):'
                    : 'New Password (Optional):'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={language === 'ur' ? 'کم از کم 4 حروف درج کریں' : 'Enter at least 4 characters'}
                    className="w-full min-h-[44px] pl-9 pr-11 py-2 bg-slate-50 focus:bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {newPassword.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    {language === 'ur' ? 'نئے پاسورڈ کی تصدیق (Confirm Password):' : 'Confirm New Password:'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={language === 'ur' ? 'پاسورڈ دوبارہ لکھیں' : 'Re-enter new password'}
                      className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-50 focus:bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Invite Code Used on Sign Up (Sign-up field 5) + Own Invite Code */}
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  {language === 'ur' ? 'استعمال شدہ انوائٹ کوڈ (Signup Invite Code):' : 'Signup Invite Code:'}
                </label>
                <div className="relative">
                  <Gift className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    readOnly={Boolean(user.inviteCode)}
                    value={user.inviteCode ? user.inviteCode : inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder={user.inviteCode ? user.inviteCode : 'Optional friend invite code'}
                    className={`w-full min-h-[44px] pl-9 pr-3 py-2 border rounded-xl text-sm font-mono uppercase focus:outline-none ${
                      user.inviteCode
                        ? 'bg-slate-100 border-slate-200 text-slate-700'
                        : 'bg-slate-50 focus:bg-white border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  {language === 'ur' ? 'آپ کا اپنا انوائٹ کوڈ (Your Invite Code):' : 'Your Own Invite Code:'}
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Gift className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      readOnly
                      value={ownInviteCode}
                      className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-sm font-mono font-bold text-emerald-900 select-all focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => safeCopy(ownInviteCode, 'ownCode')}
                    className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedField === 'ownCode' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedField === 'ownCode' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSaving}
              className={`w-full min-h-[48px] py-2.5 px-4 rounded-xl text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 ${
                isBlue
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-700 hover:from-blue-500 hover:to-indigo-600'
                  : 'bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600'
              }`}
            >
              <Save className="w-4 h-4" />
              <span>
                {isSaving
                  ? language === 'ur'
                    ? 'محفوظ ہو رہا ہے...'
                    : 'Saving...'
                  : language === 'ur'
                  ? 'پروفائل تبدیلیاں محفوظ کریں'
                  : 'Save Profile Changes'}
              </span>
            </button>
          </form>

          {/* Footer Security & Sign Out */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{language === 'ur' ? '100% محفوظ اکاؤنٹ' : 'Secured Player Profile'}</span>
            </div>

            <button
              type="button"
              onClick={() => {
                soundManager.playClick();
                onClose();
                onLogout();
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{language === 'ur' ? 'لاگ آؤٹ' : 'Sign Out'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
