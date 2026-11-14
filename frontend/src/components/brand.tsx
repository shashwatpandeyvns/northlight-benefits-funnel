import { useId } from 'react';
import { BRAND_NAME } from '@funnel/shared';

/** "Northlight": a four-point north star rising over a horizon arc. Decorative; the wordmark carries the name. */
export function BrandMark({ className = 'size-9' }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0f6a72" />
          <stop offset="1" stopColor="#08474d" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${id}-bg)`} />
      <path d="M7 29.5c3.8-4.6 8.2-6.9 13-6.9s9.2 2.3 13 6.9" fill="none" stroke="#ffffff" strokeOpacity="0.9" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M20 7.5l1.9 6.1 6.1 1.9-6.1 1.9-1.9 6.1-1.9-6.1-6.1-1.9 6.1-1.9z" fill="#f2b544" />
    </svg>
  );
}

/** Splits the fixed shared brand name into a display word and a small-caps descriptor. */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  const [first, ...rest] = BRAND_NAME.split(' ');
  return (
    <span className="flex items-center gap-2.5">
      <BrandMark className={compact ? 'size-8' : 'size-9'} />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[1.3rem] font-semibold text-ink">{first}</span>
        <span className="mt-1 text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-subtle">{rest.join(' ')}</span>
      </span>
    </span>
  );
}

/** Dawn over layered hills with a path to the horizon: guidance, not bureaucracy. */
export function HeroArt({ className = '' }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 480 160" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e6f2f0" />
          <stop offset="1" stopColor="#fbf3e2" />
        </linearGradient>
        <radialGradient id={`${id}-sun`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#f7c763" />
          <stop offset="1" stopColor="#f2b544" />
        </radialGradient>
      </defs>
      <rect width="480" height="160" fill={`url(#${id}-sky)`} />
      <circle cx="300" cy="112" r="64" fill="#f2b544" opacity="0.18" />
      <circle cx="300" cy="112" r="40" fill={`url(#${id}-sun)`} />
      <path d="M352 34l2.6 8.4 8.4 2.6-8.4 2.6-2.6 8.4-2.6-8.4-8.4-2.6 8.4-2.6z" fill="#f2b544" />
      <path d="M96 52l1.6 5 5 1.6-5 1.6-1.6 5-1.6-5-5-1.6 5-1.6z" fill="#2a9d8f" opacity="0.6" />
      <path d="M0 118c60-26 118-34 178-22s116 10 170-8 96-14 132 0v72H0z" fill="#9fd0c8" />
      <path d="M0 136c74-22 150-24 226-8s148 14 254-10v42H0z" fill="#2a9d8f" />
      <path d="M0 150c90-14 190-14 300-2 70 7 130 4 180-6v18H0z" fill="#0d5c63" />
      <path d="M300 117c-12 10-30 16-36 26s-26 14-40 17" fill="none" stroke="#fdf1d8" strokeWidth="5" strokeLinecap="round" opacity="0.9" />
    </svg>
  );
}

/** Success badge for the result screen: a check drawn inside a soft halo, with small stars. */
export function DoneArt({ className = 'size-24' }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false" className={className}>
      <circle cx="48" cy="48" r="46" fill="#e5f3ea" />
      <circle cx="48" cy="48" r="32" fill="#1c7a45" />
      <path d="M34 49l9.5 9.5L63 39" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className="check-draw" />
      <path d="M82 14l1.6 5 5 1.6-5 1.6-1.6 5-1.6-5-5-1.6 5-1.6z" fill="#f2b544" />
      <path d="M13 70l1.2 3.6 3.6 1.2-3.6 1.2-1.2 3.6-1.2-3.6-3.6-1.2 3.6-1.2z" fill="#2a9d8f" />
    </svg>
  );
}
