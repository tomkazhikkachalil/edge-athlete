'use client';

// Family console, Phase 6c: "Spotted: [thing]" under a caption on the review
// screen. Text only (src/lib/family/hints.ts): the athlete's own name and
// school, and the shape of an address, a phone number or an email. Tap Show
// to mark where. A hint only; it never blocks or changes a decision.

import { useMemo, useState } from 'react';
import { captionHints, hintKinds, hintRuns, HINT_LABEL, type HintFacts, type HintKind } from '@/lib/family/hints';

export default function HintedText({ text, facts, className }: { text: string; facts: HintFacts; className: string }) {
  const { firstName, lastName, school } = facts;
  const hints = useMemo(() => captionHints(text, { firstName, lastName, school }), [text, firstName, lastName, school]);
  const [shown, setShown] = useState<HintKind | null>(null);
  if (hints.length === 0) return <p className={className}>{text}</p>;
  const kinds = hintKinds(hints);
  return (
    <>
      <p className={className}>
        {shown
          ? hintRuns(text, hints, shown).map((r, i) =>
              r.marked ? (
                <mark key={i} className="rounded bg-warning-soft px-0.5 text-warning-fg" data-family-hint-mark="">{r.text}</mark>
              ) : (
                <span key={i}>{r.text}</span>
              )
            )
          : text}
      </p>
      <div className="flex flex-wrap gap-2" data-family-hints="">
        {kinds.map(kind => (
          <span key={kind} className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-warning-border bg-warning-soft pl-3 pr-1 text-xs font-semibold text-warning-fg" data-family-hint={kind}>
            Spotted: {HINT_LABEL[kind]}
            <button
              type="button"
              aria-pressed={shown === kind}
              onClick={() => setShown(shown === kind ? null : kind)}
              className="inline-flex min-h-[36px] items-center rounded-full border border-warning-border bg-surface px-3 text-xs font-bold text-primary"
            >
              {shown === kind ? 'Hide' : 'Show'}
            </button>
          </span>
        ))}
      </div>
    </>
  );
}
