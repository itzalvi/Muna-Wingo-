import React from 'react';
import { X, BookOpen, ShieldCheck } from 'lucide-react';
import { AppTheme } from '../types/game';

interface RulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: 'ur' | 'en';
  theme?: AppTheme;
}

export const RulesModal: React.FC<RulesModalProps> = ({
  isOpen,
  onClose,
  language,
  theme = 'blue'
}) => {
  if (!isOpen) return null;

  const isBlue = theme === 'blue';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-3">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div
          className={`text-white px-5 py-3.5 flex items-center justify-between ${
            isBlue
              ? 'bg-gradient-to-r from-blue-700 to-indigo-800'
              : 'bg-gradient-to-r from-emerald-700 to-teal-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-white" />
            <h3 className="font-bold text-base">
              {language === 'ur' ? 'منا ونگو - کھیلنے کا مکمل طریقہ' : 'Muna WinGo - How to Play Rules'}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-full hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 overflow-y-auto space-y-4 text-xs text-slate-700 leading-relaxed">
          {/* Official Game Logo Banner */}
          <div className="flex justify-center py-1">
            <img
              src="/muna-logo-512.png"
              alt="Muna WinGo Official Logo"
              className="h-28 w-28 object-contain rounded-full shadow-md"
            />
          </div>

          {language === 'ur' ? (
            <>
              {/* Urdu Explanation */}
              <div
                className={`p-3 rounded-2xl border ${
                  isBlue
                    ? 'bg-blue-50 border-blue-200 text-blue-950'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                <h4 className="font-bold text-sm mb-1">منا ونگو (Muna WinGo) 1 منٹ لاٹری کیا ہے؟</h4>
                <p>
                  ہر 1 منٹ بعد ایک بے ترتیب نمبر (0 تا 9) اور رنگ کا اعلان ہوتا ہے۔ آخری 5 سیکنڈ میں بیٹ بند ہو جاتی ہے۔ درست پیشگوئی پر منافع فوراً آپ کے اکاؤنٹ میں شامل ہو جاتا ہے۔
                </p>
              </div>

              {/* Color Rules */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-sm">1. رنگوں کے انعامات (Color Rules):</h4>
                <div className="space-y-1.5 pl-2">
                  <div className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-full bg-[#18b660] shrink-0 mt-0.5" />
                    <div>
                      <strong>سبز (Green):</strong> Rs 100+ پر 1.96X (Rs 100 پر 196 / Rs 1000 پر 1960) اور Rs 100 سے کم پر 1.90X (Rs 10 پر 19)۔ اگر 5 آئے تو 1.425X–1.47X۔
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-full bg-[#ea384c] shrink-0 mt-0.5" />
                    <div>
                      <strong>سرخ (Red):</strong> Rs 100+ پر 1.96X (Rs 100 پر 196 / Rs 1000 پر 1960) اور Rs 100 سے کم پر 1.90X (Rs 10 پر 19)۔ اگر 0 آئے تو 1.425X–1.47X۔
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-full bg-[#9c27b0] shrink-0 mt-0.5" />
                    <div>
                      <strong>جامنی (Violet):</strong> اگر 0 یا 5 آئے تو 4.28X تا 4.41X بھاری انعام ملے گا!
                    </div>
                  </div>
                </div>
              </div>

              {/* Number Rules */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-sm">2. مخصوص نمبرز (Numbers 0-9):</h4>
                <p className="pl-2">
                  اگر آپ کسی بھی ایک نمبر (0 سے 9) پر بیٹ لگاتے ہیں اور وہی نمبر نکل آتا ہے تو آپ کو رقم کا <strong>8.55X تا 8.82X</strong> منافع ملتا ہے!
                </p>
              </div>

              {/* Big & Small Rules */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-sm">3. بڑا اور چھوٹا (Big & Small):</h4>
                <ul className="list-disc pl-5 space-y-1">
                  <li><strong>بڑا (Big):</strong> نمبر 5, 6, 7, 8, 9 (Rs 10 پر 19 | Rs 100 پر 196 | Rs 1000 پر 1960)</li>
                  <li><strong>چھوٹا (Small):</strong> نمبر 0, 1, 2, 3, 4 (Rs 10 پر 19 | Rs 100 پر 196 | Rs 1000 پر 1960)</li>
                </ul>
              </div>

              {/* EasyPaisa & JazzCash rules */}
              <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-200 text-emerald-950 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>ڈپازٹ، وڈرا اور بونس اصول:</span>
                </div>
                <p>
                  • نیا اکاؤنٹ بنانے پر <strong>10 روپے</strong> سائن اپ بونس ملتا ہے۔<br />
                  • <strong>100 پہ Rs 10، 300 پہ Rs 20</strong> اور <strong>500+ ڈپازٹ پر 20% بونس</strong> ملتا ہے۔<br />
                  • <strong>1 ممبر انوائٹ پر Rs 100 بونس</strong>، <strong>100 ممبرز انوائٹ پر Rs 30,000 ماہانہ تنخواہ</strong> اور ڈپازٹ کا <strong>7% کمیشن</strong> ملتا ہے۔<br />
                  • وڈرا کم از کم <strong>500 روپے</strong> ہے جو ایڈمن پینل سے منظوری کے بعد منتقل ہوتا ہے۔<br />
                  • <strong>VIP لیول اور XP:</strong> ہر Rs 1 بیٹ پر <strong>+1 XP</strong> ملتا ہے۔ لیول بڑھنے پر <strong>Rs 500,000</strong> تک وڈرا حد اور خصوصی پروفائل بیجز ان لاک ہوتے ہیں۔
                </p>
              </div>
            </>
          ) : (
            <>
              {/* English Explanation */}
              <div
                className={`p-3 rounded-2xl border ${
                  isBlue
                    ? 'bg-blue-50 border-blue-200 text-blue-950'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                <h4 className="font-bold text-sm mb-1">What is Muna WinGo?</h4>
                <p>
                  Each round draws a winning number (0–9) with matching colors and Big/Small results. Betting locks during the final 5 seconds.
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-sm">1. Color Payout Rules:</h4>
                <div className="space-y-1.5 pl-2">
                  <div className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-full bg-[#18b660] shrink-0 mt-0.5" />
                    <div>
                      <strong>Green:</strong> Rs 100+ pays <strong>1.96X</strong> (Rs 100 → Rs 196 | Rs 1,000 → Rs 1,960). Under Rs 100 pays <strong>1.90X</strong> (Rs 10 → Rs 19). If 5 appears → <strong>1.425X–1.47X</strong>.
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-full bg-[#ea384c] shrink-0 mt-0.5" />
                    <div>
                      <strong>Red:</strong> Rs 100+ pays <strong>1.96X</strong> (Rs 100 → Rs 196 | Rs 1,000 → Rs 1,960). Under Rs 100 pays <strong>1.90X</strong> (Rs 10 → Rs 19). If 0 appears → <strong>1.425X–1.47X</strong>.
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-full bg-[#9c27b0] shrink-0 mt-0.5" />
                    <div>
                      <strong>Violet:</strong> If 0 or 5 appears → <strong>4.28X–4.41X</strong> multiplier!
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-sm">2. Number Predictions (0-9):</h4>
                <p className="pl-2">
                  If the winning number matches your exact choice, receive an <strong>8.55X (under Rs 100) to 8.82X (Rs 100+)</strong> payout.
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-900 text-sm">3. Big & Small:</h4>
                <ul className="list-disc pl-5 space-y-1">
                  <li><strong>Big (5, 6, 7, 8, 9):</strong> <strong>1.90X</strong> under Rs 100 (Rs 10 → Rs 19) · <strong>1.96X</strong> for Rs 100+ (Rs 100 → Rs 196, Rs 1,000 → Rs 1,960)</li>
                  <li><strong>Small (0, 1, 2, 3, 4):</strong> <strong>1.90X</strong> under Rs 100 (Rs 10 → Rs 19) · <strong>1.96X</strong> for Rs 100+ (Rs 100 → Rs 196, Rs 1,000 → Rs 1,960)</li>
                </ul>
              </div>

              <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-200 text-emerald-950 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Deposits, Withdrawals &amp; Bonuses:</span>
                </div>
                <p>
                  • Rs 10 Sign-Up Bonus on new accounts.<br />
                  • Min deposit: Rs 50 • <strong>Rs 10 Bonus</strong> on Rs 100+, <strong>Rs 20 Bonus</strong> on Rs 300+, <strong>20% Bonus</strong> on Rs 500+.<br />
                  • <strong>1 Member Invite = Rs 100 Bonus</strong>, <strong>100 Members Invite = Rs 30,000 Monthly Salary</strong> + <strong>7% Referral Commission</strong> on friend deposits.<br />
                  • Min withdrawal: Rs 500 (approved via Admin Panel).<br />
                  • <strong>VIP Progression:</strong> Earn <strong>1 XP per Rs 1 bet</strong> to unlock exclusive profile badges &amp; higher withdrawal limits up to <strong>Rs 500,000</strong>.
                </p>
              </div>
            </>
          )}

          <button
            onClick={onClose}
            className={`w-full py-3 text-white font-bold rounded-xl shadow-md transition-colors cursor-pointer ${
              isBlue ? 'bg-blue-600 hover:bg-blue-700' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {language === 'ur' ? 'سمجھ آگئی (Got it)' : 'Understood, Let\'s Play'}
          </button>
        </div>
      </div>
    </div>
  );
};
