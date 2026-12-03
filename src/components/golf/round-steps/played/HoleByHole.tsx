'use client';

import { useState } from 'react';
import StrokesDial from '@/components/golf/scoring/StrokesDial';
import { HoleKeys, PuttsCapsule, PuttsFixed, ScoreFooter, StatLamp } from '@/components/golf/scoring/ScoreControls';
import { PenaltyEntryRow, PenaltyStack } from '@/components/golf/scoring/PenaltyParts';
import { WarningIcon } from '@/components/golf/scoring/icons';
import { confirmedScore, holeKeyRows, isRecorded, maxPutts, shownScore, toneTextVar, toneVar, withPutts, withStrokes, type CardHole } from '@/lib/golf/score-card';
import { DROPS_MAX, holeDrops, nextHoleLabel, playedScoreName, type HolePatch } from '@/lib/golf/played-entry';
import { fixedPutts, startingPutts, type PlayedHole } from '@/lib/golf/played-scores';
import { PUTTING_LABEL, type PuttingMode } from '@/lib/golf/putting-rule';
import type { CardHoleFacts } from './ScorecardGrid';
import { TeeDot } from './QuickEditor';

/**
 * Hole by hole (Tom's played-round spec, Nov 28 2026 — E): one hole with the
 * LIVE scoring card's own controls — the strokes dial, the putts capsule,
 * the FIR and GIR lamps, the hole keys, the penalty entry and its stack,
 * Previous and the green next key — imported as they are, never copied.
 *
 * The rules are the live card's (score-card.ts): an unscored hole shows par
 * and 2 putts, and is recorded when the strokes or putts change, a number is
 * tapped, or the green key is pressed. Previous and a jump key record
 * nothing. Not carried over: the LIVE badge, the map, "plays like", the tee
 * selector, per-hole Photo / Video and the totals strip (the player bar has
 * the total).
 *
 * Indoors (Dec 2 2026) the putts follow the round's rule: an unscored hole
 * shows 1 putt on a Gimme round (not 2), and on Auto 2 the capsule is the
 * live card's read-only plate.
 */
interface HoleByHoleProps {
  facts: CardHoleFacts;
  hole: PlayedHole;
  /** Every hole number on the card, in order. */
  numbers: readonly number[];
  /** The player's holes: which keys wear a check. */
  holes: readonly PlayedHole[];
  /** A hole's par, for its key's colour and mark. */
  parOf: (hole: number) => number;
  teeKey: string | null;
  /** An indoor round's putting rule; null outdoors. */
  rule?: { mode: PuttingMode } | null;
  onPatch: (patch: HolePatch) => void;
  onHole: (hole: number) => void;
}

function Stack({ label, value, dot }: { label: string; value: string; dot?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="ea-mech-micro inline-flex items-center gap-1.5">{dot}{label}</span>
      <span className="ea-mech-readout text-base leading-5">{value}</span>
    </div>
  );
}

export default function HoleByHole({ facts, hole, numbers, holes, parOf, teeKey, rule = null, onPatch, onHole }: HoleByHoleProps) {
  // Keyed by the hole from the step, so the entry closes when the hole changes.
  const [dropOpen, setDropOpen] = useState(false);
  const card: CardHole = { strokes: typeof hole.strokes === 'number' && hole.strokes > 0 ? hole.strokes : null, putts: typeof hole.putts === 'number' ? hole.putts : startingPutts(rule), par: facts.par };
  const fixed = fixedPutts(rule);
  const shown = shownScore(card);
  const named = playedScoreName(shown.strokes, facts.par);
  const drops = holeDrops(hole);
  const index = numbers.indexOf(facts.hole);
  const last = index === numbers.length - 1;
  const par3 = facts.par === 3;
  const keyScores = new Map<number, { strokes: number; par: number }>();
  for (const h of holes) if (typeof h.strokes === 'number' && h.strokes > 0) keyScores.set(h.hole_number, { strokes: h.strokes, par: parOf(h.hole_number) });

  const next = () => {
    // The green key records what is showing, defaults included.
    if (!isRecorded(card)) onPatch(confirmedScore(card));
    if (!last) onHole(numbers[index + 1]);
  };

  return (
    <div className="flex flex-col gap-3" data-played-hole={facts.hole}>
      {/* E1 — the hole plate */}
      <div className="ea-mech-panel flex h-[76px] items-center gap-[18px] rounded-2xl px-3.5 max-[359px]:gap-3">
        <div className="flex shrink-0 flex-col">
          <span className="ea-mech-micro">Hole</span>
          <span className="ea-mech-readout text-[40px] leading-[42px]" data-played-hole-number="">{facts.hole}</span>
        </div>
        <Stack label="Par" value={String(facts.par)} />
        {facts.handicap ? <Stack label="Hcp" value={String(facts.handicap)} /> : null}
        {facts.yardage ? <Stack label="Yds" value={String(facts.yardage)} dot={<TeeDot teeKey={teeKey} />} /> : null}
        <span
          className="ea-mech-readout relative ml-auto inline-flex h-7 shrink-0 items-center overflow-hidden rounded-full px-2.5 text-xs uppercase"
          style={{ color: toneTextVar(named.tone) }}
          data-played-score-name=""
        >
          <span aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: toneVar(named.tone), opacity: 0.18 }} />
          <span className="relative">{named.name}</span>
        </span>
      </div>

      {/* E2 — the scoring cluster: the live card's dial, capsule and lamps */}
      <div className="flex items-center justify-center gap-2.5 max-[389px]:gap-2" data-scoring-cluster="">
        <div className="min-w-0 max-w-[190px] flex-1">
          <StrokesDial strokes={shown.strokes} par={facts.par} onChange={strokes => onPatch(withStrokes(card, strokes))} onConfirm={() => onPatch(confirmedScore(card))} />
        </div>
        {fixed === null ? (
          <PuttsCapsule putts={shown.putts} max={maxPutts(card)} onChange={putts => onPatch(withPutts(card, putts))} onConfirm={() => onPatch(confirmedScore(card))} />
        ) : (
          <PuttsFixed putts={Math.min(fixed, shown.strokes)} rule={rule ? PUTTING_LABEL[rule.mode] : ''} />
        )}
        <div className="flex shrink-0 flex-col items-center gap-3">
          <div className={par3 ? 'opacity-[0.35]' : undefined}>
            <StatLamp label="FIR" caption="Fairway" on={hole.fairway_hit === true} onToggle={() => onPatch({ fairway_hit: !(hole.fairway_hit === true) })} disabled={par3} />
          </div>
          <StatLamp label="GIR" caption="Green" on={hole.green_in_regulation === true} onToggle={() => onPatch({ green_in_regulation: !(hole.green_in_regulation === true) })} />
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => setDropOpen(true)}
              aria-label={`Drops, ${drops.length} on this hole`}
              aria-expanded={dropOpen}
              data-played-drops-key=""
              className="ea-mech-btn relative inline-flex h-[52px] w-[52px] items-center justify-center rounded-full"
              style={{ backgroundColor: 'var(--mech-tile)', boxShadow: 'inset 0 0 0 1.5px var(--mech-danger-ring)', color: 'var(--mech-danger)' }}
            >
              <WarningIcon size={22} />
              <span
                aria-hidden="true"
                className="ea-mech-readout absolute -right-1 -top-1 inline-flex h-5 min-w-[20px] items-center justify-center rounded-[10px] px-1 text-[11px]"
                style={drops.length > 0
                  ? { backgroundColor: 'var(--mech-bad-text)', color: 'var(--mech-surface)', boxShadow: '0 0 0 2px var(--mech-surface)' }
                  : { backgroundColor: 'var(--mech-key)', color: 'var(--mech-text-soft)', boxShadow: '0 0 0 2px var(--mech-surface)' }}
                data-played-drops-badge=""
              >
                {drops.length}
              </span>
            </button>
            <span className="ea-mech-micro" aria-hidden="true">Drops</span>
          </div>
        </div>
      </div>

      {/* E3 — previous / next hole, or the drop entry in its place */}
      {dropOpen ? (
        <PenaltyEntryRow
          full={drops.length >= DROPS_MAX}
          onAdd={entry => {
            onPatch({ drops: [...drops, entry] });
            setDropOpen(false);
          }}
          onCancel={() => setDropOpen(false)}
        />
      ) : (
        <ScoreFooter
          onPrevious={() => { if (index > 0) onHole(numbers[index - 1]); }}
          onNext={next}
          nextLabel={nextHoleLabel(facts.hole, numbers)}
          first={index <= 0}
          busy={false}
          busyLabel=""
        />
      )}

      {/* E4 — the hole keys (a large screen jumps from the card instead) */}
      <div className="ea-mech-played-holekeys">
        <HoleKeys rows={holeKeyRows(numbers.length, numbers[0] ?? 1)} current={facts.hole} scores={keyScores} onJump={onHole} />
      </div>

      {/* E5 — this hole's drops */}
      <PenaltyStack entries={drops} onRemove={i => onPatch({ drops: drops.filter((_, at) => at !== i) })} />
    </div>
  );
}
