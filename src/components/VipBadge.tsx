import React from 'react';
import { Lock } from 'lucide-react';
import { getVipTierByLevel } from '../utils/vip';

interface VipBadgeProps {
  level: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  locked?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<VipBadgeProps['size']>, string> = {
  xs: 'w-6 h-6',
  sm: 'w-8 h-8',
  md: 'w-11 h-11',
  lg: 'w-16 h-16',
};

export const VipBadge: React.FC<VipBadgeProps> = ({
  level,
  size = 'sm',
  locked = false,
  className = '',
}) => {
  const tier = getVipTierByLevel(level);
  const gradId = `vip-grad-${tier.level}-${size}`;

  const renderEmblemPath = () => {
    switch (tier.level) {
      case 0:
        // Starter Shield
        return (
          <path
            d="M24 11L35 16V25C35 31.5 30 36.2 24 38C18 36.2 13 31.5 13 25V16L24 11Z"
            fill="rgba(255,255,255,0.22)"
            stroke="white"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        );
      case 1:
        // Silver Twin-Wing Crest
        return (
          <g stroke="white" strokeWidth="2.1" strokeLinejoin="round">
            <path
              d="M24 11L28.5 20.5L38 22L31 28.5L32.8 38L24 33.4L15.2 38L17 28.5L10 22L19.5 20.5L24 11Z"
              fill="rgba(255,255,255,0.26)"
            />
          </g>
        );
      case 2:
        // Golden Crown
        return (
          <g stroke="white" strokeWidth="2.1" strokeLinejoin="round">
            <path
              d="M12 32L10 17L18 23L24 13L30 23L38 17L36 32H12Z"
              fill="rgba(255,255,255,0.28)"
            />
            <rect x="13" y="34" width="22" height="3.5" rx="1.5" fill="white" stroke="none" />
          </g>
        );
      case 3:
        // Platinum Compass Star
        return (
          <g stroke="white" strokeWidth="2" strokeLinejoin="round">
            <path
              d="M24 9L28 20L39 24L28 28L24 39L20 28L9 24L20 20L24 9Z"
              fill="rgba(255,255,255,0.32)"
            />
            <circle cx="24" cy="24" r="3.5" fill="white" stroke="none" />
          </g>
        );
      case 4:
        // Emerald Crest Shield + Gem
        return (
          <g stroke="white" strokeWidth="2.1" strokeLinejoin="round">
            <path
              d="M24 10L36 15V25.5C36 32.5 30.5 37.5 24 39.5C17.5 37.5 12 32.5 12 25.5V15L24 10Z"
              fill="rgba(255,255,255,0.2)"
            />
            <path d="M24 16L30 24L24 32L18 24L24 16Z" fill="white" stroke="none" />
          </g>
        );
      case 5:
        // Diamond Prism
        return (
          <g stroke="white" strokeWidth="2.1" strokeLinejoin="round">
            <polygon
              points="16,13 32,13 38,21 24,38 10,21"
              fill="rgba(255,255,255,0.26)"
            />
            <line x1="10" y1="21" x2="38" y2="21" stroke="white" strokeWidth="1.8" />
            <polyline points="16,13 24,21 32,13" fill="none" stroke="white" strokeWidth="1.6" />
          </g>
        );
      default:
        // VIP 6 Imperial Crest
        return (
          <g stroke="white" strokeWidth="2" strokeLinejoin="round">
            <path
              d="M11 31L9 16L17.5 22L24 11L30.5 22L39 16L37 31H11Z"
              fill="rgba(255,255,255,0.32)"
            />
            <path d="M24 18L27.5 24L24 29L20.5 24L24 18Z" fill="#fde68a" stroke="none" />
            <rect x="12" y="33.5" width="24" height="4" rx="2" fill="#fde68a" stroke="none" />
          </g>
        );
    }
  };

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${SIZE_CLASSES[size]} ${
        locked ? 'opacity-50 grayscale' : ''
      } ${className}`}
    >
      <svg viewBox="0 0 48 48" className="w-full h-full drop-shadow-sm" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={tier.gradientFrom} />
            <stop offset="100%" stopColor={tier.gradientTo} />
          </linearGradient>
        </defs>
        <circle
          cx="24"
          cy="24"
          r="22"
          fill={`url(#${gradId})`}
          stroke={tier.borderColor}
          strokeWidth="2.5"
        />
        {renderEmblemPath()}
      </svg>
      {locked && (
        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-slate-900 text-white border border-white/70 flex items-center justify-center shadow">
          <Lock className="w-2.5 h-2.5" />
        </span>
      )}
    </div>
  );
};
