'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '@/components/Toast';
import { useCheers } from '@/hooks/useCheers';
import { CHEERS, type CheerKey } from '@/lib/play/cheers';

/**
 * The cheer rail (Tom's live stage spec, Dec 1 2026 — C4): the round's six
 * reactions, in the app's own order, as round keys down the right edge of
 * the stage. A tap sends the cheer, bumps its count and floats the emoji;
 * a key the viewer has used is lit.
 *
 * The rules are the app's and did not change: every tap is one cheer (a
 * person may send the same one again; the server holds a held finger to 60
 * a minute), a player may cheer their own round, a signed-out visitor is
 * sent to log in, and a round that is not live takes no cheer (the keys
 * show their counts and stay still).
 *
 * The floats are the page's, fixed above the scoring card (a player
 * mid-entry sees a cheer), as before.
 */
interface CheerRailProps {
  contextKey: string;
  signedIn: boolean;
  /** Keys the viewer is known to have sent (from the round's cheer history). */
  sentBefore?: ReadonlySet<string>;
  /** A cheer of the viewer's went out (the Feed shows it at once). */
  onSent?: (key: CheerKey) => void;
  /** A signed-out tap. */
  onNeedsLogin: () => void;
}

export default function CheerRail({ contextKey, signedIn, sentBefore, onSent, onNeedsLogin }: CheerRailProps) {
  const { totals, total, live, ready, floats, send } = useCheers(contextKey);
  const { showNotice } = useToast();
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [popped, setPopped] = useState<string | null>(null);

  const tap = async (key: CheerKey) => {
    if (!live) return;
    if (!signedIn) { onNeedsLogin(); return; }
    setPopped(key);
    window.setTimeout(() => setPopped(p => (p === key ? null : p)), 220);
    const out = await send(key);
    if (out === 'ok') {
      setSent(prev => new Set(prev).add(key));
      onSent?.(key);
    } else if (out === 'slow_down') showNotice('Easy there', 'Cheers are cooling down — try again in a moment.');
    else if (out === 'not_live') showNotice('This round has finished', 'Cheers are for live rounds.');
    else if (out === 'error') showNotice('Your cheer did not send', 'Please try again.');
  };

  return (
    <div className="live-stage-rail absolute right-[10px] z-[3] gap-[6px]" role="group" aria-label="Cheers" data-cheers={contextKey} data-cheers-live={live ? '' : undefined}>
      {floats.length > 0 && typeof document !== 'undefined' && createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[70] h-0" aria-hidden>
          {floats.map(f => (
            <span key={f.id} className="ea-cheer-float absolute bottom-0 text-3xl" style={{ left: `${f.left}%` }} data-cheer-float>
              {f.emoji}
            </span>
          ))}
        </div>,
        document.body
      )}
      <span className="sr-only" data-cheers-total>{total} {total === 1 ? 'cheer' : 'cheers'}</span>
      {ready && CHEERS.map(c => {
        const mine = sent.has(c.key) || !!sentBefore?.has(c.key);
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => { void tap(c.key); }}
            aria-disabled={!live || undefined}
            aria-label={`${c.label} — ${totals[c.key]}`}
            aria-pressed={mine}
            data-cheer={c.key}
            data-cheer-sent={mine ? '' : undefined}
            data-cheer-pop={popped === c.key ? '' : undefined}
            className="live-stage-cheer relative inline-flex h-[44px] w-[44px] items-center justify-center rounded-full"
          >
            <span className="text-[20px] leading-none" aria-hidden>{c.emoji}</span>
            <span className="live-stage-cheer-count ea-mech-readout absolute -bottom-[2px] -right-[2px] inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-[4px] text-[9px] leading-none" data-cheer-count="">{totals[c.key]}</span>
          </button>
        );
      })}
    </div>
  );
}
