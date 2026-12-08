'use client';

import type { ReactNode } from 'react';
import { AvatarImage } from '@/components/OptimizedImage';
import { getInitials } from '@/lib/formatters';

/**
 * Family console primitives. Every colour is one of the app's own tokens
 * (docs/specs/family-console.md: the mockup's hex values are not copied),
 * so light, dark and Ink all follow the rest of the app.
 */

export type Tone = 'ok' | 'warn' | 'danger' | 'brand' | 'off';

const LAMP: Record<Tone, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  danger: 'bg-danger',
  brand: 'bg-brand',
  off: 'bg-decor',
};

/** 8px status dot. Decorative: the text beside it carries the meaning. */
export function Lamp({ tone }: { tone: Tone }) {
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 rounded-full ${LAMP[tone]}`} />;
}

/** The uppercase, letter-spaced section label. */
export function Eyebrow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`text-[11px] font-semibold uppercase tracking-[0.14em] text-muted ${className}`}>{children}</span>
  );
}

/** The card every Family console block sits on. */
export const CARD = 'ea-surface rounded-2xl';
export const CARD_WARN = 'ea-surface rounded-2xl !border-warning-border';
export const BTN_PRIMARY =
  'ea-cta inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white disabled:opacity-50';
export const BTN_GHOST =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-strong px-4 text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50';
export const BTN_BRAND_OUTLINE =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-brand/50 px-4 text-sm font-semibold text-brand-fg hover:bg-brand-soft transition-colors disabled:opacity-50';
export const BTN_ICON =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-strong text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50';
export const BTN_ICON_DANGER =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-danger-border text-danger-fg hover:bg-danger-soft transition-colors disabled:opacity-50';

/** Avatar with the status ring: solid green = all set, dashed amber =
 *  setup unfinished, none = no ring (a transferred athlete). */
/**
 * A section whose load FAILED (the network, or a 5xx): one line and a way
 * back, instead of a section that is silently missing. A 403 or 404 is an
 * answer, not a failure: the caller keeps the section hidden for those.
 */
export function LoadFailed({ what, onRetry, className = '' }: { what: string; onRetry: () => void; className?: string }) {
  return (
    <div className={`${CARD} flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${className}`} role="alert" data-family-load-failed="">
      <p className="text-sm text-secondary">{what} did not load.</p>
      <button type="button" onClick={onRetry} className="min-h-[44px] rounded-xl border border-border-strong px-4 text-sm font-semibold text-primary">
        Retry
      </button>
    </div>
  );
}
/** Did this response fail, as opposed to answer "not yours"? */
export const loadFailed = (status: number) => status >= 500 || status === 429;

export function RingAvatar({
  src,
  name,
  size,
  ring,
  count = 0,
}: {
  src: string | null | undefined;
  name: string;
  size: number;
  ring: 'ok' | 'setup' | 'none';
  count?: number;
}) {
  const ringClass =
    ring === 'ok' ? 'border-2 border-success' : ring === 'setup' ? 'border-2 border-dashed border-warning' : 'border-2 border-transparent';
  return (
    <span className={`relative inline-flex shrink-0 rounded-full p-0.5 ${ringClass}`}>
      <AvatarImage src={src} alt="" size={size} fallbackInitials={getInitials(name)} />
      {count > 0 && (
        <span
          aria-hidden="true"
          className="absolute -right-1 -top-1 h-5 min-w-[20px] rounded-full bg-danger px-1 text-center text-[11px] font-bold leading-5 text-white ring-2 ring-canvas"
        >
          {count > 9 ? '9+' : count}
        </span>
      )}
    </span>
  );
}

/** Segmented progress: `done` of `total` lit. */
export function Segments({ done, total, tone = 'ok' }: { done: number; total: number; tone?: Tone }) {
  return (
    <span className="flex gap-1" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-1 flex-1 rounded-full ${i < done ? LAMP[tone] : 'bg-surface-sunken'}`} />
      ))}
    </span>
  );
}
