import React, { useState, useEffect, useRef } from 'react';
import {
  Phone,
  Lock,
  User,
  Eye,
  EyeOff,
  LogIn,
  UserPlus,
  ShieldCheck,
  AlertCircle,
  Gift
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { AppTheme, RegisteredUser } from '../types/game';
import { soundManager } from '../utils/audio';
import { PWAInstallButton } from './PWAInstallButton';
import { auth, googleProvider } from '../firebase';
import { ensureFirebaseUserDocs } from '../services/firestoreSync';

interface AuthSuccessPayload {
  serverTime?: number;
  sessionToken?: string;
  balanceToken?: string;
  balance?: number;
  balanceUpdatedAt?: number;
  commitHashes?: Record<number, string>;
  transactions?: import('../types/game').PaymentTransaction[];
  bets?: import('../types/game').UserBet[];
  historyByMode?: Record<import('../types/game').GameTimeOption, import('../types/game').DrawResult[]>;
  referralEarnings?: number;
  invitedCount?: number;
  sessionPassword?: string;
}

interface AuthScreenProps {
  onAuthSuccess: (user: RegisteredUser, isNewSignup: boolean, serverPayload?: AuthSuccessPayload) => void;
  language: 'ur' | 'en';
  theme: AppTheme;
  onOpenAdmin?: () => void;
}

const PENDING_REF_KEY = 'muna_pending_ref';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthSuccess,
  language,
  theme,
  onOpenAdmin
}) => {
  const isBlue = theme === 'blue';
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');

  // Form fields
  const [fullName, setFullName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [inviteCode, setInviteCode] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState<boolean>(false);

  // Secret 5-tap admin trigger on logo
  const [logoTapCount, setLogoTapCount] = useState<number>(0);
  const lastTapRef = useRef<number>(0);

  // Clean up legacy localStorage user/balance caches, pre-warm backend, & read ?ref= / ?invite=
  useEffect(() => {
    void fetch('/api/health', { cache: 'no-store' }).catch(() => {});
    try {
      localStorage.removeItem('muna_registered_users');
      localStorage.removeItem('muna_user_balances');
      localStorage.removeItem('aloye_wingo_balance');

      const params = new URLSearchParams(window.location.search);
      const refFromUrl = (params.get('ref') || params.get('invite') || '').trim();
      if (refFromUrl) {
        localStorage.setItem(PENDING_REF_KEY, refFromUrl);
        setInviteCode(refFromUrl);
        setMode('signup');
      } else {
        const storedRef = localStorage.getItem(PENDING_REF_KEY) || '';
        if (storedRef) {
          setInviteCode(storedRef);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const normalizePhone = (raw: string) => raw.replace(/[^\d+]/g, '').trim();

  const handleLogoTap = () => {
    soundManager.playClick();
    const now = Date.now();
    if (now - lastTapRef.current > 3000) {
      setLogoTapCount(1);
    } else {
      const next = logoTapCount + 1;
      setLogoTapCount(next);
      if (next >= 5) {
        setLogoTapCount(0);
        soundManager.playCash();
        onOpenAdmin?.();
      }
    }
    lastTapRef.current = now;
  };

  const switchMode = (nextMode: 'signin' | 'signup') => {
    soundManager.playClick();
    setMode(nextMode);
    setError(null);
  };

  const resolvePendingInvite = () => {
    const typed = inviteCode.trim();
    if (typed) return typed;
    try {
      return (localStorage.getItem(PENDING_REF_KEY) || '').trim() || undefined;
    } catch {
      return undefined;
    }
  };

  const postAuthWithRetry = async (url: string, payload: Record<string, unknown>) => {
    let lastNetworkError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          cache: 'no-store',
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        // Retry once on transient 502/503/504 gateway errors (cold serverless start)
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
          continue;
        }
        const data = await res.json().catch(() => null);
        return { res, data };
      } catch (err) {
        clearTimeout(timeoutId);
        lastNetworkError = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
          continue;
        }
      }
    }
    throw lastNetworkError || new Error('NETWORK_ERROR');
  };

  const performMobileSignup = async (
    nameVal: string,
    cleanPhone: string,
    passVal: string,
    refCode?: string
  ): Promise<boolean> => {
    let res: Response;
    let data: Record<string, unknown> | null;
    try {
      const result = await postAuthWithRetry('/api/auth/signup', {
        fullName: nameVal.trim(),
        phone: cleanPhone,
        password: passVal,
        inviteCode: refCode || undefined,
      });
      res = result.res;
      data = result.data;
    } catch {
      setError(
        language === 'ur'
          ? 'سرور سے رابطہ نہیں ہو سکا، براہ کرم انٹرنیٹ چیک کر کے دوبارہ کوشش کریں'
          : 'Could not connect to server. Please check your connection and try again.'
      );
      return false;
    }

    if (res.status === 403 || data?.blocked) {
      setError('This mobile number has been blocked by Admin.');
      return false;
    }
    if (res.status === 409) {
      setError(
        language === 'ur'
          ? 'اس موبائل نمبر پر اکاؤنٹ پہلے سے موجود ہے، براہ کرم سائن ان کریں'
          : 'An account with this mobile number already exists. Please Sign In.'
      );
      return false;
    }
    if (!res.ok || !data?.user) {
      const msg = typeof data?.error === 'string' && data.error ? data.error : `Server error (${res.status})`;
      setError(
        res.status === 400
          ? msg
          : language === 'ur'
          ? `اکاؤنٹ بنانے میں مسئلہ پیش آیا (${res.status})، براہ کرم دوبارہ کوشش کریں`
          : `Could not create account (${msg}). Please try again.`
      );
      return false;
    }

    try {
      localStorage.removeItem(PENDING_REF_KEY);
    } catch {
      // ignore
    }
    soundManager.playCash();
    onAuthSuccess(data.user as RegisteredUser, true, {
      serverTime: data.serverTime as number | undefined,
      sessionToken: data.sessionToken as string | undefined,
      balanceToken: data.balanceToken as string | undefined,
      balance: data.balance as number | undefined,
      balanceUpdatedAt: data.balanceUpdatedAt as number | undefined,
      commitHashes: data.commitHashes as Record<number, string> | undefined,
      transactions: data.transactions as import('../types/game').PaymentTransaction[] | undefined,
      bets: data.bets as import('../types/game').UserBet[] | undefined,
      historyByMode: data.historyByMode as Record<import('../types/game').GameTimeOption, import('../types/game').DrawResult[]> | undefined,
      referralEarnings: data.referralEarnings as number | undefined,
      invitedCount: data.invitedCount as number | undefined,
      sessionPassword: passVal,
    });
    return true;
  };

  const performMobileSignin = async (
    cleanPhone: string,
    passVal: string
  ): Promise<boolean> => {
    let res: Response;
    let data: Record<string, unknown> | null;
    try {
      const result = await postAuthWithRetry('/api/auth/signin', {
        phone: cleanPhone,
        password: passVal,
      });
      res = result.res;
      data = result.data;
    } catch {
      setError(
        language === 'ur'
          ? 'سرور سے رابطہ نہیں ہو سکا، براہ کرم انٹرنیٹ چیک کر کے دوبارہ کوشش کریں'
          : 'Could not connect to server. Please check your connection and try again.'
      );
      return false;
    }

    if (res.status === 403 || data?.blocked) {
      setError('This mobile number has been blocked by Admin.');
      return false;
    }

    if (res.ok && data?.user) {
      try {
        localStorage.removeItem(PENDING_REF_KEY);
      } catch {
        // ignore
      }
      soundManager.playCash();
      onAuthSuccess(data.user as RegisteredUser, false, {
        serverTime: data.serverTime as number | undefined,
        sessionToken: data.sessionToken as string | undefined,
        balanceToken: data.balanceToken as string | undefined,
        balance: data.balance as number | undefined,
        balanceUpdatedAt: data.balanceUpdatedAt as number | undefined,
        commitHashes: data.commitHashes as Record<number, string> | undefined,
        transactions: data.transactions as import('../types/game').PaymentTransaction[] | undefined,
        bets: data.bets as import('../types/game').UserBet[] | undefined,
        historyByMode: data.historyByMode as Record<import('../types/game').GameTimeOption, import('../types/game').DrawResult[]> | undefined,
        referralEarnings: data.referralEarnings as number | undefined,
        invitedCount: data.invitedCount as number | undefined,
        sessionPassword: passVal,
      });
      return true;
    }

    if (res.status === 401) {
      setError(
        language === 'ur'
          ? 'غلط پاسورڈ! براہ کرم درست پاسورڈ درج کریں'
          : 'Incorrect password. Please try again.'
      );
      return false;
    }

    if (res.status === 404 && data?.deleted) {
      setError('This mobile number has been blocked or removed by Admin.');
      return false;
    }

    if (res.status >= 500) {
      setError(
        language === 'ur'
          ? 'سرور مصروف ہے، براہ کرم چند سیکنڈ بعد دوبارہ کوشش کریں'
          : `Server busy (${res.status}). Please try again in a moment.`
      );
      return false;
    }

    setError(
      language === 'ur'
        ? 'اس نمبر پر کوئی اکاؤنٹ نہیں ملا۔ براہ کرم پہلے نیا اکاؤنٹ بنائیں (Sign Up)'
        : 'No account found for this number. Please Create New Account first.'
    );
    return false;
  };

  const performGoogleAuth = async () => {
    soundManager.playClick();
    setError(null);
    setIsGoogleLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const refCode = resolvePendingInvite();
      const fsData = await ensureFirebaseUserDocs(cred.user, refCode);

      let serverPayload: AuthSuccessPayload = {
        balance: fsData.balance,
        referralEarnings: fsData.referralEarnings,
      };
      let resolvedUser: RegisteredUser = fsData.user;
      let isNewSignup = Date.now() - (fsData.user.createdAt || Date.now()) < 15000;

      try {
        const { res, data } = await postAuthWithRetry('/api/auth/google-sync', {
          id: cred.user.uid,
          email: cred.user.email || '',
          fullName: cred.user.displayName || fsData.user.fullName,
          phone: cred.user.phoneNumber || cred.user.email || 'google-account',
          inviteCode: refCode || undefined,
          firestoreBalance: fsData.balance,
          firestoreReferralEarnings: fsData.referralEarnings,
        });
        if (res.status === 403 || data?.blocked) {
          setError('This account has been blocked by Admin.');
          return;
        }
        if (res.ok && data?.user) {
          resolvedUser = {
            ...(data.user as RegisteredUser),
            email: (data.user as RegisteredUser).email || cred.user.email || fsData.user.email,
            authProvider: 'google',
          };
          isNewSignup = Boolean(data.isNewUser);
          serverPayload = {
            serverTime: data.serverTime as number | undefined,
            sessionToken: data.sessionToken as string | undefined,
            balanceToken: data.balanceToken as string | undefined,
            balance: typeof data.balance === 'number' ? data.balance : fsData.balance,
            balanceUpdatedAt: data.balanceUpdatedAt as number | undefined,
            commitHashes: data.commitHashes as Record<number, string> | undefined,
            transactions: data.transactions as import('../types/game').PaymentTransaction[] | undefined,
            bets: data.bets as import('../types/game').UserBet[] | undefined,
            historyByMode: data.historyByMode as Record<import('../types/game').GameTimeOption, import('../types/game').DrawResult[]> | undefined,
            referralEarnings:
              typeof data.referralEarnings === 'number'
                ? data.referralEarnings
                : fsData.referralEarnings,
            invitedCount: data.invitedCount as number | undefined,
          };
        }
      } catch {
        // Firestore profile succeeded; proceed smoothly with cloud session
      }

      try {
        localStorage.removeItem(PENDING_REF_KEY);
      } catch {
        // ignore
      }
      soundManager.playCash();
      onAuthSuccess(resolvedUser, isNewSignup, serverPayload);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError(
          language === 'ur'
            ? 'گوگل سائن ان ونڈو بند کر دی گئی، براہ کرم دوبارہ کوشش کریں'
            : 'Google Sign-In was cancelled. Please try again.'
        );
      } else if (code === 'auth/popup-blocked') {
        setError(
          language === 'ur'
            ? 'براؤزر نے پاپ اپ بلاک کر دیا ہے، براہ کرم پاپ اپ کی اجازت دیں'
            : 'Pop-up was blocked by your browser. Please allow pop-ups and try again.'
        );
      } else {
        setError(
          language === 'ur'
            ? 'گوگل سائن ان مکمل نہیں ہو سکا، براہ کرم دوبارہ کوشش کریں'
            : 'Could not complete Google Sign-In. Please try again.'
        );
      }
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone || cleanPhone.length < 10) {
      setError(
        language === 'ur'
          ? 'براہ کرم 11 ہندسوں کا درست موبائل نمبر درج کریں (مثال: 03001234567)'
          : 'Please enter a valid 11-digit mobile number (e.g. 03001234567)'
      );
      return;
    }

    if (!password || password.length < 4) {
      setError(
        language === 'ur'
          ? 'پاسورڈ کم از کم 4 حروف یا ہندسوں کا ہونا ضروری ہے'
          : 'Password must be at least 4 characters long'
      );
      return;
    }

    if (mode === 'signup') {
      if (!fullName.trim() || fullName.trim().length < 2) {
        setError(
          language === 'ur'
            ? 'براہ کرم اپنا پورا نام درج کریں'
            : 'Please enter your full name'
        );
        return;
      }

      if (password !== confirmPassword) {
        setError(
          language === 'ur'
            ? 'دونوں پاسورڈ آپس میں نہیں ملتے، دوبارہ چیک کریں'
            : 'Passwords do not match. Please verify.'
        );
        return;
      }

      setIsSubmitting(true);
      try {
        await performMobileSignup(fullName, cleanPhone, password, resolvePendingInvite());
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setIsSubmitting(true);
      try {
        await performMobileSignin(cleanPhone, password);
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-950 flex flex-col items-center justify-center sm:py-6">
      <div className="relative w-full max-w-md min-h-screen sm:min-h-[760px] bg-slate-900 sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        {/* Transparent Animated Front Loading Poster Layer Underneath */}
        <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden">
          <img
            src="/assets/aistudio/1794315787253_17b88589.jpg"
            alt="Muna WinGo Background"
            className="w-full h-full object-cover object-center opacity-35 animate-bg-kenburns"
          />
          <div
            className={`absolute inset-0 ${
              isBlue
                ? 'bg-gradient-to-b from-blue-950/70 via-slate-950/55 to-blue-950/80'
                : 'bg-gradient-to-b from-emerald-950/70 via-slate-950/55 to-emerald-950/80'
            }`}
          />
          <div className="absolute -top-12 -right-10 w-44 h-44 rounded-full bg-amber-400/20 blur-2xl animate-pulse" />
          <div
            className={`absolute bottom-10 -left-12 w-52 h-52 rounded-full blur-3xl animate-pulse ${
              isBlue ? 'bg-blue-500/25' : 'bg-emerald-500/25'
            }`}
          />
        </div>

        {/* Top Brand Hero Banner */}
        <div
          className={`relative z-10 px-5 pt-5 pb-9 text-white backdrop-blur-[2px] transition-colors duration-300 ${
            isBlue
              ? 'bg-gradient-to-br from-blue-700/75 via-indigo-700/70 to-blue-900/75'
              : 'bg-gradient-to-br from-emerald-700/75 via-teal-700/70 to-emerald-900/75'
          }`}
        >
          <div className="flex items-center justify-between mb-3 gap-2">
            <span className="text-xs font-semibold text-white/85 tracking-wide truncate">
              Official Player Portal
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <PWAInstallButton language={language} />
            </div>
          </div>

          <div className="flex flex-col items-center text-center animate-fade-up">
            <div className="relative flex items-center justify-center mb-3">
              <span
                className="w-7 h-7 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-700 text-white text-xs font-digital font-black flex items-center justify-center shadow-lg border border-emerald-200/70 absolute -left-10 top-2 animate-bounce"
                style={{ animationDuration: '2.4s' }}
              >
                1
              </span>
              <span
                className="w-7 h-7 rounded-full bg-gradient-to-br from-rose-400 to-red-700 text-white text-xs font-digital font-black flex items-center justify-center shadow-lg border border-rose-200/70 absolute -right-10 bottom-1 animate-bounce"
                style={{ animationDuration: '2.8s', animationDelay: '250ms' }}
              >
                2
              </span>

              <button
                type="button"
                onClick={handleLogoTap}
                className="w-24 h-24 rounded-full overflow-hidden bg-slate-900/20 shadow-2xl border-2 border-white/90 ring-4 ring-white/25 cursor-pointer active:scale-95 transition-transform animate-float-slow"
                aria-label="Muna WinGo Logo"
              >
                <img
                  src="/muna-logo-512.png"
                  alt="Muna WinGo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain rounded-full"
                />
              </button>
            </div>

            <h1 className="font-sans font-black text-2xl tracking-wider uppercase leading-tight text-white drop-shadow-sm">
              MUNA WINGO
            </h1>
            <p className="text-xs font-extrabold tracking-widest text-amber-200 uppercase mt-0.5">
              LIVE PREDICTION GAME
            </p>
            <p className="text-xs text-white/90 mt-1.5 max-w-xs">
              {mode === 'signin'
                ? language === 'ur'
                  ? 'گیم کھیلنے کے لیے اپنے اکاؤنٹ میں سائن ان کریں'
                  : 'Sign in to your account to enter the live game'
                : language === 'ur'
                ? 'نیا اکاؤنٹ بنائیں اور فوری لائیو بیٹنگ شروع کریں'
                : 'Create a new account and start playing immediately'}
            </p>
          </div>
        </div>

        {/* Main Auth Card Content */}
        <div className="relative z-10 flex-1 -mt-5 bg-white/82 backdrop-blur-md rounded-t-3xl px-5 pt-6 pb-8 flex flex-col justify-between border-t border-white/50 shadow-[0_-10px_30px_rgba(0,0,0,0.2)]">
          <div key={mode} className="space-y-5 animate-fade-up">
            {/* Segmented Switcher: Sign In vs Create New Account */}
            <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-slate-200/80 backdrop-blur-xs rounded-2xl border border-slate-200/90">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className={`min-h-[44px] py-2 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  mode === 'signin'
                    ? isBlue
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-emerald-600 text-white shadow-md'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>{language === 'ur' ? 'سائن ان (Sign In)' : 'Sign In'}</span>
              </button>

              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`min-h-[44px] py-2 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  mode === 'signup'
                    ? isBlue
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-emerald-600 text-white shadow-md'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>{language === 'ur' ? 'نیا اکاؤنٹ (Sign Up)' : 'Create Account'}</span>
              </button>
            </div>

            {/* Sign-Up Bonus Notice */}
            {mode === 'signup' && (
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-emerald-50/95 border border-emerald-200 text-emerald-800 text-xs font-bold">
                <Gift className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {language === 'ur'
                    ? 'نیا اکاؤنٹ بنانے پر Rs 10 سائن اپ بونس ملے گا!'
                    : 'Get Rs 10 Sign-Up Bonus on creating a new account!'}
                </span>
              </div>
            )}

            {/* Error Alert Banner */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 bg-rose-50/95 text-rose-700 rounded-2xl border border-rose-200 text-xs font-semibold leading-relaxed animate-fade-up"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            {/* Google Cloud Sign-In (Multi-device Real-Time Sync) */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={performGoogleAuth}
                disabled={isGoogleLoading || isSubmitting}
                className="w-full min-h-[48px] py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-sm shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
                  />
                </svg>
                <span>
                  {isGoogleLoading
                    ? language === 'ur'
                      ? 'گوگل سے جڑ رہا ہے...'
                      : 'Connecting with Google...'
                    : language === 'ur'
                    ? 'گوگل سے جاری رکھیں (Live Sync)'
                    : 'Continue with Google'}
                </span>
              </button>

              <div className="flex items-center gap-2.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                <span className="flex-1 h-px bg-slate-200" />
                <span>{language === 'ur' ? 'یا موبائل نمبر سے' : 'or mobile number'}</span>
                <span className="flex-1 h-px bg-slate-200" />
              </div>
            </div>

            {/* Auth Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    {language === 'ur' ? 'پورا نام (Full Name):' : 'Full Name:'}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={language === 'ur' ? 'مثال: علی رضا' : 'e.g. Ali Raza'}
                      className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-white/95 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
                    />
                  </div>
                </div>
              )}

              {/* Mobile Number */}
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  {language === 'ur' ? 'موبائل نمبر (Mobile Number):' : 'Mobile Number:'}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="03XXXXXXXXX"
                    className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-white/95 border border-slate-300 rounded-xl text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
                  />
                </div>
              </div>

              {/* Password */}
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  {language === 'ur' ? 'پاسورڈ (Password):' : 'Password:'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={language === 'ur' ? 'کم از کم 4 حروف درج کریں' : 'Enter at least 4 characters'}
                    className="w-full min-h-[46px] pl-10 pr-11 py-2.5 bg-white/95 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Confirm Password & Optional Invite Code (Sign Up only) */}
              {mode === 'signup' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      {language === 'ur' ? 'پاسورڈ کی تصدیق (Confirm Password):' : 'Confirm Password:'}
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={language === 'ur' ? 'پاسورڈ دوبارہ لکھیں' : 'Re-enter password'}
                        className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-white/95 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      {language === 'ur' ? 'انوائٹ کوڈ (اختیاری / Optional):' : 'Invite Code (Optional):'}
                    </label>
                    <div className="relative">
                      <Gift className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="03XXXXXXXXX"
                        className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-white/95 border border-slate-300 rounded-xl text-sm font-mono uppercase text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
                      />
                    </div>
                  </div>
                </>
              )}

              {/* Submit Action */}
              <button
                type="submit"
                disabled={isSubmitting}
                className={`relative overflow-hidden w-full min-h-[50px] py-3 px-5 rounded-xl font-bold text-sm text-white shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 ${
                  isBlue
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-700 hover:from-blue-500 hover:to-indigo-600 shadow-blue-600/25'
                    : 'bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 shadow-emerald-600/25'
                }`}
              >
                <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/25 to-transparent animate-[shimmer_2.4s_infinite] pointer-events-none" />
                {isSubmitting ? (
                  <span className="relative">{language === 'ur' ? 'براہ کرم انتظار کریں...' : 'Please wait...'}</span>
                ) : mode === 'signin' ? (
                  <>
                    <LogIn className="w-4 h-4 relative" />
                    <span className="relative">{language === 'ur' ? 'سائن ان کریں اور گیم کھولیں' : 'Sign In & Open Game'}</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4 relative" />
                    <span className="relative">{language === 'ur' ? 'نیا اکاؤنٹ بنائیں اور گیم کھیلیں' : 'Create Account & Play'}</span>
                  </>
                )}
              </button>
            </form>

            {/* Quick Mode Switch Helper */}
            <div className="text-center pt-1">
              {mode === 'signin' ? (
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="text-xs font-semibold text-slate-700 hover:text-slate-950 py-2 px-3 cursor-pointer"
                >
                  {language === 'ur'
                    ? 'اکاؤنٹ نہیں ہے؟ نیا اکاؤنٹ بنائیں (Sign Up)'
                    : "Don't have an account? Create New Account"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="text-xs font-semibold text-slate-700 hover:text-slate-950 py-2 px-3 cursor-pointer"
                >
                  {language === 'ur'
                    ? 'پہلے سے اکاؤنٹ موجود ہے؟ سائن ان کریں (Sign In)'
                    : 'Already have an account? Sign In'}
                </button>
              )}
            </div>
          </div>

          {/* Bottom Security Footer */}
          <div className="pt-5 mt-4 border-t border-slate-300/60 flex items-center justify-center gap-2 text-[11px] text-slate-600 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {language === 'ur'
                ? '100% محفوظ اکاؤنٹ • ایزی پیسہ اور جیز کیش سپورٹڈ'
                : '100% Secure Player Account · EasyPaisa & JazzCash'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
