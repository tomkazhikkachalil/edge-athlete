'use client';

import { CARD_STROKES_MAX, CARD_STROKES_MIN, puttTone, toneTextVar, toneVar } from '@/lib/golf/score-card';
import { DROPS_MAX, PUTT_KEYS, holeDrops, puttKeyFor, puttKeyLabel, scoreKeys, withDropAdded, withDropRemoved, type HolePatch } from '@/lib/golf/played-entry';
import { fixedPutts, type PlayedHole } from '@/lib/golf/played-scores';
import { PUTTING_LABEL, type PuttingMode } from '@/lib/golf/putting-rule';
import { teeDotColour } from '@/lib/golf/tees';
import { MinusIcon, PlusIcon } from '@/components/golf/scoring/icons';
import type { CardHoleFacts } from './ScorecardGrid';
import ScoreMark from '@/components/golf/scoring/ScoreMark';

/**
 * The quick editor under the card (Tom's played-round spec, Nov 28 2026 —
 * D3): the selected hole's score, putts, fairway, green and drops, each a
 * single tap. It draws and reports a patch; the step writes it.
 *
 *  - The score keys are this hole's own (par − 2 … par + 3); − and + reach
 *    any other score. A tap on the lit key clears the score.
 *  - A putts tap on a hole that has a score moves on (`onPutts` decides).
 *  - Putts wear plain round keys in a recessed tray: never mistaken for the
 *    score keys above them.
 *  - Indoors on Auto 2 (Dec 2 2026) the rule sets the putts: the tray is a
 *    read-only plate with the number and a Next hole key in the keys' place.
 */
interface QuickEditorProps {
  facts: CardHoleFacts;
  hole: PlayedHole;
  /** The tee in play: its dot sits before the yardage. */
  teeKey: string | null;
  onPatch: (patch: HolePatch) => void;
  /** A putts key was tapped (after its patch): the step may move on. */
  onPutts: () => void;
  /** An indoor round's putting rule; null outdoors. */
  rule?: { mode: PuttingMode } | null;
  /** Auto 2's Next hole key; null on the card's last hole. */
  onNext?: (() => void) | null;
}

function FlagIcon() {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 21V4" />
      <path d="M6 4.5 17 8l-11 4" fill="currentColor" />
    </svg>
  );
}

export function TeeDot({ teeKey, size = 8 }: { teeKey: string | null; size?: number }) {
  if (!teeKey) return null;
  const colour = teeDotColour(teeKey);
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, backgroundColor: colour ?? 'transparent', boxShadow: '0 0 0 1px var(--mech-dot-ring)' }}
      data-played-tee-dot=""
    />
  );
}

export default function QuickEditor({ facts, hole, teeKey, onPatch, onPutts, rule = null, onNext = null }: QuickEditorProps) {
  const strokes = typeof hole.strokes === 'number' && hole.strokes > 0 ? hole.strokes : null;
  const putts = puttKeyFor(hole.putts);
  const fixed = fixedPutts(rule);
  const drops = holeDrops(hole);
  const par3 = facts.par === 3;
  const fir = hole.fairway_hit === true;
  const gir = hole.green_in_regulation === true;
  const step = (delta: number) => onPatch({ strokes: strokes === null ? facts.par : strokes + delta });

  return (
    <section aria-label={`Hole ${facts.hole}`} className="ea-mech-panel flex flex-col gap-2.5 rounded-[18px] px-3 pb-3 pt-2.5" data-played-editor={facts.hole}>
      {/* 1 — the hole line */}
      <div className="flex h-11 items-center gap-2">
        <span className="ea-mech-micro">Hole</span>
        <span className="ea-mech-readout text-[26px] leading-none" data-played-editor-hole="">{facts.hole}</span>
        <span className="ea-mech-readout text-xs uppercase" style={{ color: 'var(--mech-accent-light)' }}>Par {facts.par}</span>
        {facts.yardage ? (
          <span className="ea-mech-micro inline-flex min-w-0 items-center gap-1.5 max-[359px]:hidden">
            <TeeDot teeKey={teeKey} />
            <span className="truncate">{facts.yardage} yds</span>
          </span>
        ) : null}
        <span className="ea-mech-micro ml-auto max-[389px]:hidden">Score</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 min-[390px]:ml-0">
          <button type="button" onClick={() => step(-1)} disabled={strokes !== null && strokes <= CARD_STROKES_MIN} aria-label="One stroke fewer" className="ea-mech-round inline-flex h-11 w-11 items-center justify-center" data-played-score-minus="">
            <MinusIcon size={18} />
          </button>
          <button type="button" onClick={() => step(1)} disabled={strokes !== null && strokes >= CARD_STROKES_MAX} aria-label="One stroke more" className="ea-mech-round inline-flex h-11 w-11 items-center justify-center" data-played-score-plus="">
            <PlusIcon size={18} />
          </button>
        </span>
      </div>

      {/* 2 — the score keys */}
      <div role="group" aria-label="Score" className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }} data-played-score-keys="">
        {scoreKeys(facts.par).map(key => {
          const selected = strokes === key.strokes;
          return (
            <button
              key={key.strokes}
              type="button"
              onClick={() => onPatch({ strokes: selected ? null : key.strokes })}
              aria-pressed={selected}
              aria-label={`${key.strokes}, ${key.name}`}
              data-played-score-key={key.strokes}
              className="ea-mech-played-well ea-mech-btn relative flex h-[54px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl"
              style={selected ? { boxShadow: 'inset 0 0 0 2px var(--mech-selected-border), 0 0 10px var(--mech-selected-glow)' } : undefined}
            >
              {selected && <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-xl" style={{ backgroundColor: toneVar(key.tone), opacity: 0.22 }} />}
              <span className="relative flex h-[33px] w-[33px] items-center justify-center">
                <ScoreMark kind={key.mark} size={26} colour={toneVar(key.tone)} />
                <span className="ea-mech-readout relative text-lg leading-none" style={{ color: toneTextVar(key.tone) }}>{key.strokes}</span>
              </span>
              <span className="ea-mech-readout relative max-w-full truncate text-[8px] font-medium uppercase leading-[10px] tracking-[0.04em]" style={{ color: selected ? 'var(--mech-text)' : 'var(--mech-label)' }}>{key.name}</span>
            </button>
          );
        })}
      </div>

      {/* 3 — the putts tray, or the rule's plate when the rule sets the putts */}
      {fixed !== null ? (
        <div role="group" aria-label={`Putts: ${strokes === null ? fixed : Math.min(fixed, strokes)}, set by the putting rule`} className="ea-mech-played-tray flex items-center gap-2.5 rounded-[26px] p-1 pl-3" data-played-putts-fixed="">
          <span className="flex shrink-0 flex-col items-center" style={{ color: 'var(--mech-media-text)' }}>
            <FlagIcon />
            <span className="ea-mech-micro text-[9px] !text-inherit" style={{ letterSpacing: '0.12em' }}>Putts</span>
          </span>
          <span className="ea-mech-readout text-[22px] leading-none text-[color:var(--mech-text)]" data-played-putts-number="">{strokes === null ? fixed : Math.min(fixed, strokes)}</span>
          <span className="ea-mech-micro min-w-0 truncate" data-played-putts-rule="">{rule ? PUTTING_LABEL[rule.mode] : ''}</span>
          <button
            type="button"
            onClick={() => onNext?.()}
            disabled={!onNext || strokes === null}
            data-played-next-hole=""
            className="ea-mech-played-putt ea-mech-btn ml-auto inline-flex h-11 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-semibold text-[color:var(--mech-text)] disabled:opacity-40"
          >
            Next hole
          </button>
        </div>
      ) : (
        <div role="group" aria-label="Putts" className="ea-mech-played-tray flex items-center gap-1.5 rounded-[26px] p-1 pl-3" data-played-putts-tray="">
          <span className="flex shrink-0 flex-col items-center" style={{ color: 'var(--mech-media-text)' }}>
            <FlagIcon />
            <span className="ea-mech-micro text-[9px] !text-inherit" style={{ letterSpacing: '0.12em' }}>Putts</span>
          </span>
          {PUTT_KEYS.map(key => {
            const selected = putts === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  onPatch({ putts: key });
                  onPutts();
                }}
                aria-pressed={selected}
                aria-label={`${puttKeyLabel(key)} putts`}
                data-played-putt-key={key}
                className="ea-mech-played-putt ea-mech-btn ea-mech-readout relative flex h-11 min-w-0 flex-1 items-center justify-center rounded-full text-[15px]"
                style={selected ? { boxShadow: 'inset 0 0 0 2px var(--mech-selected-border), 0 0 10px var(--mech-selected-glow)', color: 'var(--mech-text)' } : undefined}
              >
                {selected && <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full" style={{ backgroundColor: toneVar(puttTone(key)), opacity: 0.25 }} />}
                <span className="relative">{puttKeyLabel(key)}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 4 — fairway, green, drops */}
      <div className="flex items-center gap-1.5">
        {([
          { label: 'FIR', name: 'Fairway hit', on: fir, off: par3, hook: 'fir', patch: { fairway_hit: !fir } },
          { label: 'GIR', name: 'Green in regulation', on: gir, off: false, hook: 'gir', patch: { green_in_regulation: !gir } },
        ] as const).map(lamp => (
          <button
            key={lamp.label}
            type="button"
            onClick={() => onPatch(lamp.patch)}
            disabled={lamp.off}
            aria-pressed={lamp.on}
            aria-label={lamp.off ? `${lamp.name}: a par 3 has no fairway` : lamp.name}
            data-played-lamp={lamp.hook}
            className="ea-mech-played-well ea-mech-played-toggle ea-mech-btn inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl text-[13px] font-semibold disabled:opacity-[0.35]"
          >
            <span aria-hidden="true" className="ea-mech-played-lampdot inline-block h-2 w-2 rounded-full" />
            {lamp.label}
          </button>
        ))}
        <div role="group" aria-label="Drops" className="ea-mech-played-tray flex h-11 w-[124px] shrink-0 items-center justify-between rounded-[22px]" data-played-drops="">
          <button type="button" onClick={() => onPatch({ drops: withDropRemoved(drops) })} disabled={drops.length === 0} aria-label="One drop fewer" className="ea-mech-btn inline-flex h-11 w-11 items-center justify-center rounded-full text-[color:var(--mech-text)] disabled:opacity-40" data-played-drops-minus="">
            <MinusIcon size={16} />
          </button>
          <span className="flex flex-col items-center">
            <span className="ea-mech-readout text-[15px] leading-4" style={{ color: drops.length > 0 ? 'var(--mech-danger-text)' : 'var(--mech-label)' }} data-played-drops-count="">{drops.length}</span>
            <span className="ea-mech-readout text-[8px] font-medium uppercase leading-[10px] tracking-[0.1em]" style={{ color: 'var(--mech-danger-text)' }}>Drops</span>
          </span>
          <button type="button" onClick={() => onPatch({ drops: withDropAdded(drops) })} disabled={drops.length >= DROPS_MAX} aria-label="One drop more" className="ea-mech-btn inline-flex h-11 w-11 items-center justify-center rounded-full text-[color:var(--mech-text)] disabled:opacity-40" data-played-drops-plus="">
            <PlusIcon size={16} />
          </button>
        </div>
      </div>
    </section>
  );
}
