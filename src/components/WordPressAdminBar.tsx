import React from 'react';
import {
  Sliders,
  Gamepad2,
  DollarSign,
  ArrowDownLeft,
  ArrowUpRight,
  LogOut,
  Sparkles
} from 'lucide-react';
import { soundManager } from '../utils/audio';
import { ForcedOutcomeSpec } from '../types/game';

interface WordPressAdminBarProps {
  isAdmin: boolean;
  isAdminOpen: boolean;
  onOpenGame: () => void;
  onOpenDashboard: () => void;
  pendingDepositsCount: number;
  pendingWithdrawsCount: number;
  balance: number;
  forcedNumber: number | null;
  forcedOutcome?: ForcedOutcomeSpec | null;
  onLogout: () => void;
  language: 'ur' | 'en';
}

export const WordPressAdminBar: React.FC<WordPressAdminBarProps> = ({
  isAdmin,
  isAdminOpen,
  onOpenGame,
  onOpenDashboard,
  pendingDepositsCount,
  pendingWithdrawsCount,
  balance,
  forcedNumber,
  forcedOutcome,
  onLogout,
  language
}) => {
  if (!isAdmin) return null;

  const forcedLabel = forcedOutcome
    ? forcedOutcome.kind === 'number'
      ? `[${forcedOutcome.number}]`
      : forcedOutcome.kind === 'bigSmall'
      ? forcedOutcome.bigSmall === 'Big'
        ? 'BIG'
        : 'SMALL'
      : String(forcedOutcome.color || '').toUpperCase()
    : forcedNumber !== null
    ? `[${forcedNumber}]`
    : null;

  return (
    <div className="w-full h-11 bg-[#111827] text-[#f0f0f1] text-[11px] font-sans border-b border-slate-700 z-[60] sticky top-0 flex items-center justify-between px-2.5 sm:px-3.5 shadow-lg select-none gap-2">
      {/* Left: AI Studio style Game / Admin Panel top switcher */}
      <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none min-w-0">
        <div className="flex items-center bg-slate-800/95 p-0.5 rounded-xl border border-slate-700 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundManager.playClick();
              onOpenGame();
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer touch-manipulation ${
              !isAdminOpen
                ? 'bg-emerald-500 text-slate-950 shadow-sm font-black'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5" />
            <span>{language === 'ur' ? 'گیم' : 'Game'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundManager.playClick();
              onOpenDashboard();
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer touch-manipulation ${
              isAdminOpen
                ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>{language === 'ur' ? 'ایڈمن پینل' : 'Admin Panel'}</span>
          </button>
        </div>

        {/* Forced Outcome quick badge */}
        <button
          type="button"
          onClick={() => {
            soundManager.playClick();
            onOpenDashboard();
          }}
          className="flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer px-2 py-1 rounded-lg bg-slate-800/70 border border-slate-700/80 shrink-0 touch-manipulation"
        >
          <Sparkles className="w-3 h-3 text-amber-400" />
          <span>
            {forcedLabel ? (
              <span className="text-amber-300 font-black">{forcedLabel}</span>
            ) : (
              <span>Auto</span>
            )}
          </span>
        </button>

        {/* Pending Deposits badge */}
        <button
          type="button"
          onClick={() => {
            soundManager.playClick();
            onOpenDashboard();
          }}
          className="flex items-center gap-1 hover:text-white text-slate-300 cursor-pointer px-1.5 py-1 rounded-lg hover:bg-slate-800 shrink-0 touch-manipulation"
          title="Pending Deposits"
        >
          <ArrowDownLeft className="w-3 h-3 text-emerald-400" />
          <span className="hidden sm:inline">Dep:</span>
          <span
            className={`px-1.5 rounded-full text-[9px] font-bold ${
              pendingDepositsCount > 0
                ? 'bg-rose-600 text-white animate-pulse'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {pendingDepositsCount}
          </span>
        </button>

        {/* Pending Withdrawals badge */}
        <button
          type="button"
          onClick={() => {
            soundManager.playClick();
            onOpenDashboard();
          }}
          className="flex items-center gap-1 hover:text-white text-slate-300 cursor-pointer px-1.5 py-1 rounded-lg hover:bg-slate-800 shrink-0 touch-manipulation"
          title="Pending Withdrawals"
        >
          <ArrowUpRight className="w-3 h-3 text-orange-400" />
          <span className="hidden sm:inline">Wth:</span>
          <span
            className={`px-1.5 rounded-full text-[9px] font-bold ${
              pendingWithdrawsCount > 0
                ? 'bg-rose-600 text-white animate-pulse'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {pendingWithdrawsCount}
          </span>
        </button>

        {/* Live Balance indicator */}
        <div className="hidden md:flex items-center gap-1 text-slate-400 font-mono shrink-0">
          <DollarSign className="w-3 h-3 text-emerald-400" />
          <span>Rs {balance.toLocaleString()}</span>
        </div>
      </div>

      {/* Right: Exit Admin Session button (separate from switching back to Game) */}
      <button
        type="button"
        onClick={() => {
          soundManager.playClick();
          onLogout();
        }}
        className="flex items-center gap-1 px-2 py-1 bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white rounded-lg text-[10px] font-bold transition-colors cursor-pointer shrink-0 border border-rose-500/30 touch-manipulation"
        title={language === 'ur' ? 'ایڈمن سیشن بند کریں' : 'Lock Admin Session'}
      >
        <LogOut className="w-3 h-3" />
        <span className="hidden sm:inline">
          {language === 'ur' ? 'لاک' : 'Lock'}
        </span>
      </button>
    </div>
  );
};
