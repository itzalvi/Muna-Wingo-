import React, { useState } from 'react';
import { X, Copy, Check, Share2, MessageCircle, Gift, Users, Sparkles, Banknote } from 'lucide-react';
import { soundManager } from '../utils/audio';
import { AppTheme } from '../types/game';

interface InviteModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: 'ur' | 'en';
  theme?: AppTheme;
  referralCode?: string;
  earnedCommission?: number;
  invitedCount?: number;
}

export const InviteModal: React.FC<InviteModalProps> = ({
  isOpen,
  onClose,
  language,
  theme = 'blue',
  referralCode = 'MUNA888',
  earnedCommission = 0,
  invitedCount = 0
}) => {
  const isBlue = theme === 'blue';
  const [copied, setCopied] = useState<boolean>(false);
  const [codeCopied, setCodeCopied] = useState<boolean>(false);

  if (!isOpen) return null;

  const currentUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '';
  const activeCode = (referralCode || 'MUNA888').trim();
  const inviteLink = currentUrl
    ? `${currentUrl}/?ref=${encodeURIComponent(activeCode)}`
    : `?ref=${encodeURIComponent(activeCode)}`;
  const monthlyProgressPct = Math.min(100, Math.round((invitedCount / 100) * 100));

  const shareText =
    language === 'ur'
      ? `🎮 منا ونگو (Muna WinGo) آفیشل گیم میں شامل ہوں! نیا اکاؤنٹ بنانے پر Rs 10 سائن اپ بونس، 1 ممبر انوائٹ پر Rs 100 اور 100 ممبرز انوائٹ پر Rs 30,000 ماہانہ تنخواہ کمائیں! ایزی پیسہ اور جیز کیش فوری ڈپازٹ و وڈرا۔\nمیرا انوائٹ کوڈ: ${activeCode}\nجوائن لنک: ${inviteLink}`
      : `🎮 Join Muna WinGo! Get Rs 10 Sign-Up Bonus! Invite 1 Member = Rs 100 & 100 Members = Rs 30,000 Monthly Salary + 7% Deposit Commission! EasyPaisa & JazzCash supported.\nMy Invite Code: ${activeCode}\nJoin Link: ${inviteLink}`;

  const waShareHref = `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`;

  const safeCopyText = (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(text).catch(() => {});
      }
    } catch {
      // ignore clipboard errors in restricted iframes
    }
  };

  const handleCopyLink = () => {
    soundManager.playCash();
    safeCopyText(inviteLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyCode = () => {
    soundManager.playClick();
    safeCopyText(activeCode);
    setCodeCopied(true);
    setTimeout(() => setCodeCopied(false), 2000);
  };

  const handleNativeShare = async () => {
    soundManager.playClick();
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Muna WinGo',
          text: shareText,
          url: inviteLink
        });
      } catch {
        // Share cancelled
      }
    } else {
      handleCopyLink();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 animate-in fade-in duration-200">
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div
          className={`text-white px-5 py-4 flex items-center justify-between shrink-0 ${
            isBlue
              ? 'bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800'
              : 'bg-gradient-to-r from-emerald-700 via-teal-700 to-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-amber-300">
              <Gift className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-base leading-tight">
                {language === 'ur' ? 'انوائٹ اور ماہانہ تنخواہ (Rs 30,000)' : 'Invite & Monthly Salary'}
              </h3>
              <p className="text-[11px] text-white/85">
                {language === 'ur'
                  ? '1 ممبر انوائٹ Rs 100 • 100 ممبرز Rs 30,000 ماہانہ'
                  : '1 Member = Rs 100 • 100 Members = Rs 30,000/mo'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-full hover:bg-white/20 transition-colors cursor-pointer text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 space-y-3 text-center overflow-y-auto">
          {/* Logo & Bonus Highlight */}
          <div className="flex flex-col items-center">
            <div className="w-16 h-16 rounded-full overflow-hidden shadow-lg border-2 border-white mb-2 ring-2 ring-amber-400/60">
              <img
                src="/muna-logo-512.png"
                alt="Muna WinGo"
                className="w-full h-full object-contain rounded-full"
              />
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black mb-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-600 fill-amber-400" />
              <span>
                {language === 'ur' ? '1 انوائٹ = Rs 100 | 100 انوائٹ = Rs 30,000 تنخواہ!' : '1 Invite = Rs 100 | 100 Invites = Rs 30,000/mo!'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5 max-w-xs leading-snug">
              {language === 'ur'
                ? 'ہر 1 ممبر کے جوائن کرنے پر Rs 100، 100 ممبرز مکمل کرنے پر Rs 30,000 ماہانہ تنخواہ اور ڈپازٹ پر 7% کمیشن حاصل کریں!'
                : 'Earn Rs 100 for every 1 member invite, unlock Rs 30,000 monthly salary at 100 members, plus 7% commission on deposits!'}
            </p>
          </div>

          {/* Referral Stats */}
          <div className="grid grid-cols-2 gap-2 text-left">
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-2.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                <Users className="w-3.5 h-3.5" />
                <span>{language === 'ur' ? 'انوائٹ شدہ ممبرز' : 'Invited Members'}</span>
              </div>
              <div className="text-base font-black text-emerald-900 font-mono mt-0.5">
                {invitedCount} <span className="text-xs font-semibold text-emerald-700">/ 100</span>
              </div>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-2.5">
              <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                <Gift className="w-3.5 h-3.5" />
                <span>{language === 'ur' ? 'کل ریفرل کمائی' : 'Total Referral Earned'}</span>
              </div>
              <div className="text-base font-black text-amber-900 font-mono mt-0.5">
                Rs {earnedCommission.toLocaleString()}
              </div>
            </div>
          </div>

          {/* Salary Plan & Progress Box */}
          <div className="bg-gradient-to-r from-slate-50 to-amber-50/60 rounded-2xl p-3 border border-amber-200 text-left space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                <Banknote className="w-3.5 h-3.5 text-amber-600" />
                {language === 'ur' ? 'انوائٹ سیلری پلان (Salary Plan):' : 'Invite Salary Plan:'}
              </span>
              <span className="text-[10px] font-bold font-mono text-amber-700">
                {monthlyProgressPct}%
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="bg-white rounded-xl p-2 border border-emerald-200 text-center">
                <div className="text-[10px] font-semibold text-slate-500">
                  {language === 'ur' ? '1 ممبر انوائٹ' : '1 Member Invite'}
                </div>
                <div className="text-sm font-black font-mono text-emerald-600">Rs 100</div>
              </div>
              <div className="bg-white rounded-xl p-2 border border-amber-300 text-center">
                <div className="text-[10px] font-semibold text-slate-500">
                  {language === 'ur' ? '100 ممبرز انوائٹ' : '100 Members Invite'}
                </div>
                <div className="text-sm font-black font-mono text-amber-600">Rs 30,000 / mo</div>
              </div>
            </div>

            <div className="w-full h-2 bg-white rounded-full overflow-hidden border border-amber-200">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-amber-500 rounded-full transition-all duration-300"
                style={{ width: `${monthlyProgressPct}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-1.5 font-mono text-center pt-0.5">
              <div className="bg-white rounded-lg py-1 px-1 border border-slate-200">
                <div className="text-[9px] text-slate-500">7% on Rs 500</div>
                <div className="text-[11px] font-black text-emerald-600">+Rs 35</div>
              </div>
              <div className="bg-white rounded-lg py-1 px-1 border border-slate-200">
                <div className="text-[9px] text-slate-500">7% on Rs 1,000</div>
                <div className="text-[11px] font-black text-emerald-600">+Rs 70</div>
              </div>
              <div className="bg-white rounded-lg py-1 px-1 border border-slate-200">
                <div className="text-[9px] text-slate-500">7% on Rs 5,000</div>
                <div className="text-[11px] font-black text-emerald-600">+Rs 350</div>
              </div>
            </div>
          </div>

          {/* Referral Code Box */}
          <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200 flex items-center justify-between">
            <div className="text-left pl-1">
              <span className="text-[10px] text-slate-400 block font-medium">
                {language === 'ur' ? 'آپ کا انوائٹ کوڈ' : 'Your Invite Code'}
              </span>
              <span className="text-sm font-black font-mono text-slate-800 tracking-wider">
                {activeCode}
              </span>
            </div>
            <button
              onClick={handleCopyCode}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                codeCopied
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {codeCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{codeCopied ? (language === 'ur' ? 'کاپی ہو گیا' : 'Copied') : (language === 'ur' ? 'کوڈ کاپی کریں' : 'Copy Code')}</span>
            </button>
          </div>

          {/* Share Link & Salary Summary Box */}
          <div className="bg-slate-50 p-2.5 rounded-2xl border border-slate-200 text-left space-y-2">
            <span className="text-[10px] text-slate-400 block font-medium pl-1">
              {language === 'ur' ? 'آفیشل انوائٹ لنک (Invite Link):' : 'Official Invite Link:'}
            </span>
            <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200">
              <input
                type="text"
                readOnly
                value={inviteLink}
                className="w-full text-xs font-mono text-slate-600 bg-transparent px-1 focus:outline-none select-all truncate"
              />
              <button
                onClick={handleCopyLink}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 shrink-0 cursor-pointer ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : isBlue
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? (language === 'ur' ? 'کاپی ہو گیا' : 'Copied') : (language === 'ur' ? 'کاپی' : 'Copy')}</span>
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] font-bold px-1 text-slate-700">
              <span className="text-emerald-700">1 Member = Rs 100</span>
              <span className="text-amber-700">100 Members = Rs 30,000 Monthly</span>
            </div>
          </div>

          {/* Social Share Buttons */}
          <div className="space-y-2 pt-1">
            <a
              href={waShareHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => soundManager.playClick()}
              className="w-full py-3 bg-[#25D366] hover:bg-[#20bd5a] active:scale-98 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <MessageCircle className="w-4 h-4 fill-white" />
              <span>{language === 'ur' ? 'واٹس ایپ پر شیئر کریں (WhatsApp Share)' : 'Share on WhatsApp'}</span>
            </a>

            <button
              onClick={handleNativeShare}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 active:scale-98 text-white font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>{language === 'ur' ? 'مزید ایپس پر شیئر کریں (Share to Apps)' : 'Share via Other Apps'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
