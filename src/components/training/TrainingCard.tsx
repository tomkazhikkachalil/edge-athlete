'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';

/**
 * The Training tab's card (Training tab redesign, Task A, Dec 14 2026): a
 * panel of the workout look (`.ea-gym-panel`) with a small engraved heading.
 * Its two other states are the spec's: grey shapes the size of the content
 * while it loads (never a spinner in the middle of the tab), and one line with
 * "Try again" when it failed — the rest of the tab stays usable.
 */
export default function TrainingCard({
  heading,
  trailing,
  children,
  className = '',
  ...data
}: {
  heading?: string;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
} & Record<`data-${string}`, string | number | undefined>) {
  return (
    <section className={`ea-gym-panel min-w-0 rounded-2xl p-4 ${className}`} {...data}>
      {(heading || trailing) && (
        <div className="mb-3 flex min-h-[20px] items-center justify-between gap-3">
          {heading ? <h3 className="ea-mech-micro min-w-0">{heading}</h3> : <span />}
          {trailing}
        </div>
      )}
      {children}
    </section>
  );
}

/** Grey shapes where a card's content will be. `rows` is how many lines the content has. */
export function TrainingCardSkeleton({ rows = 3, tall = false }: { rows?: number; tall?: boolean }) {
  return (
    <section className="ea-gym-panel rounded-2xl p-4" role="status" aria-label="Loading" data-training-card-state="loading">
      <div className="animate-pulse motion-reduce:animate-none">
        <div className="h-3 w-28 rounded" style={{ backgroundColor: 'var(--gym-track)' }} />
        <div className="mt-4 space-y-3">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className={`${tall ? 'h-16' : 'h-9'} rounded-lg`} style={{ backgroundColor: 'var(--gym-track)' }} />
          ))}
        </div>
      </div>
    </section>
  );
}

/** A card that could not load: what it is, and one button. */
export function TrainingCardError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <section className="ea-gym-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4" role="alert" data-training-card-state="error">
      <p className="min-w-0 text-sm" style={{ color: 'var(--mech-text)' }}>
        {what} could not be loaded.
      </p>
      <button type="button" onClick={onRetry} className="ea-gym-key inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold" data-training-card-retry="">
        Try again
      </button>
    </section>
  );
}

export type CardLoad<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: T };

/**
 * One card's own read: it loads on mount and whenever `reloadKey` changes
 * (the tab bumps it after a save), and `retry` asks again. A read that is
 * overtaken (the profile changed, a retry) is dropped.
 */
export function useCardLoad<T>(url: string, reloadKey: number = 0): { load: CardLoad<T>; retry: () => void } {
  const [load, setLoad] = useState<CardLoad<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
        if (cancelled) return;
        if (!res.ok) {
          setLoad({ status: 'error' });
          return;
        }
        const data = (await res.json()) as T;
        if (!cancelled) setLoad({ status: 'ready', data });
      } catch {
        if (!cancelled) setLoad({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, reloadKey, attempt]);
  const retry = useCallback(() => {
    setLoad({ status: 'loading' });
    setAttempt(n => n + 1);
  }, []);
  return { load, retry };
}
