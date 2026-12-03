'use client';

import { useEffect, useRef, useState } from 'react';
import { AvatarImage } from '@/components/OptimizedImage';
import { getInitials } from '@/lib/formatters';
import KeySwitch from '@/components/mech/KeySwitch';
import { PlayerTabs } from '@/components/golf/scoring/ScoreControls';
import { playerColour } from '@/lib/golf/player-colour';
import { playedCard, toParWord, type PlayedHole } from '@/lib/golf/played-scores';
import { PUTTING_LABEL, puttingInfoLine, type PuttingMode } from '@/lib/golf/putting-rule';
import { AUTO_ADVANCE_MS, cardKey, nextHole, nineHoles, nineOf, nineStrokes, roundStats, type HolePatch, type Nine } from '@/lib/golf/played-entry';
import ScorecardGrid, { type CardHoleFacts } from './ScorecardGrid';
import QuickEditor from './QuickEditor';
import HoleByHole from './HoleByHole';

/**
 * An already-played round's Scores step (Tom's played-round spec, Nov 28
 * 2026; indoor rounds since Dec 2 2026). The round is entered ON the step, two ways that share one
 * set of holes and switch freely:
 *
 *  - Scorecard (opens first): the card, nine holes at a time, and a quick
 *    editor for the selected hole;
 *  - Hole by hole: one hole with the live scoring card's own controls.
 *
 * The step holds only what is being looked at (the mode, the player, the
 * hole). Every score goes up through `onPatch` — the composer's one writer
 * (`patchPlayedHole`) — so a hole entered in one mode shows in the other at
 * once. The live round is not touched.
 *
 * An INDOOR round is entered here too, and its putts follow the putting rule
 * picked on the course step (`rule`): the rule is said in one line, Putt out
 * is by hand, a Gimme hole starts at 1 putt when its score is entered, and
 * on Auto 2 the putts are the rule's (no tray, no capsule). The writer
 * applies it; this step only draws it.
 *
 * A phone shows one nine and one editor. From 900 px the card (both nines,
 * Out and In) holds the left column in BOTH modes and the editor the right;
 * the card then stands in for the hole keys, the arrow keys move between
 * its holes and a digit sets the selected hole's score.
 */
export interface PlayedPlayer {
  id: string;
  name: string;
  avatar_url?: string;
  isSelf: boolean;
  holes: PlayedHole[];
  /** "12.4" / "+1.5"; null when the player has no index (the chip hides). */
  handicap: string | null;
}

type Mode = 'card' | 'hole';

interface PlayedScoresStepProps {
  players: readonly PlayedPlayer[];
  /** One row per hole on the card, in order. */
  holeFacts: readonly CardHoleFacts[];
  /** The tee picked on the course step: shown, never changed here. */
  teeKey: string | null;
  onPatch: (playerId: string, hole: number, patch: HolePatch) => void;
  /** An indoor round's putting rule; null outdoors. */
  rule?: { mode: PuttingMode; gimmeFeet: number } | null;
}

const MODES = [{ value: 'card', label: 'Scorecard' }, { value: 'hole', label: 'Hole by hole' }] as const;
const STAT = 'ea-mech-played-tray flex h-[30px] min-w-0 items-center justify-between gap-1 rounded-[9px] px-2';

export default function PlayedScoresStep({ players, holeFacts, teeKey, onPatch, rule = null }: PlayedScoresStepProps) {
  const numbers = holeFacts.map(f => f.hole);
  const [mode, setMode] = useState<Mode>('card');
  const [playerId, setPlayerId] = useState(players[0]?.id ?? '');
  const playerIndex = Math.max(0, players.findIndex(p => p.id === playerId));
  const player = players[playerIndex] ?? players[0];
  const firstOpen = (holes: readonly PlayedHole[], among: readonly number[]) =>
    among.find(n => !(holes.find(h => h.hole_number === n)?.strokes)) ?? among[0] ?? 1;
  // The step opens on the first hole without a score, and then stays where
  // the person puts it: scoring a hole never moves the selection by itself.
  const [picked, setPicked] = useState<number>(() => firstOpen(players[0]?.holes ?? [], numbers));
  const hole = numbers.includes(picked) ? picked : numbers[0] ?? 1;
  const cardRef = useRef<HTMLDivElement>(null);

  // A putts tap moves on a moment later; a second tap, a hole picked by hand
  // or leaving the step cancels the move.
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAdvance = () => {
    if (advance.current !== null) clearTimeout(advance.current);
    advance.current = null;
  };
  useEffect(() => () => {
    if (advance.current !== null) clearTimeout(advance.current);
  }, []);

  if (!player) return null;

  const factsOf = (n: number): CardHoleFacts => holeFacts.find(f => f.hole === n) ?? { hole: n, par: 4 };
  const parOf = (n: number) => factsOf(n).par;
  const holeData = player.holes.find(h => h.hole_number === hole) ?? { hole_number: hole };
  const nine: Nine = nineOf(hole);
  const front = nineHoles(numbers, 'front');
  const back = nineHoles(numbers, 'back');
  const card = playedCard(player.holes, parOf);
  const stats = roundStats(player.holes, parOf);
  const colour = playerColour(playerIndex);

  const select = (n: number) => {
    cancelAdvance();
    setPicked(n);
  };
  const patch = (p: HolePatch) => onPatch(player.id, hole, p);
  // Auto 2 has no putts key to move on from: its plate carries a Next key.
  const toNext = () => {
    cancelAdvance();
    const to = nextHole(hole, numbers);
    if (to !== null) setPicked(to);
  };
  const afterPutts = () => {
    cancelAdvance();
    // Only a hole that has a score moves on; the last hole stays.
    if (!(typeof holeData.strokes === 'number' && holeData.strokes > 0)) return;
    const to = nextHole(hole, numbers);
    if (to === null) return;
    advance.current = setTimeout(() => {
      advance.current = null;
      setPicked(to);
    }, AUTO_ADVANCE_MS);
  };

  const nineLabel = (which: Nine, among: readonly number[]) => {
    const sum = among.length > 0 ? nineStrokes(player.holes, among[0], among[among.length - 1]) : null;
    return `${which === 'front' ? 'Front 9' : 'Back 9'}${sum !== null ? ` · ${sum}` : ''}`;
  };

  const playerBar = (
    <div className="ea-mech-panel flex h-[52px] min-w-0 items-center gap-2.5 rounded-2xl px-2.5" data-played-player={player.id}>
      <span className="relative block h-8 w-8 shrink-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${players.length > 1 ? colour : 'var(--mech-accent)'}` }}>
        <AvatarImage src={player.avatar_url} alt="" size={32} fallbackInitials={getInitials(player.name)} />
      </span>
      <span className="min-w-0 truncate text-[15px] font-semibold text-[color:var(--mech-text)]">{player.isSelf ? 'You' : player.name}</span>
      {player.handicap !== null && (
        <span className="ea-mech-played-tray inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[13px] px-2.5" data-played-handicap="">
          <span className="ea-mech-micro text-[9px]">Hcp</span>
          <span className="ea-mech-readout text-xs" style={{ color: 'var(--mech-accent-light)' }}>{player.handicap}</span>
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-baseline gap-2" aria-live="polite">
        <span className="ea-mech-readout text-xl leading-none" data-played-total="">{card.holes > 0 ? card.strokes : ''}</span>
        <span className="ea-mech-readout text-sm leading-none" style={{ color: card.toPar !== null && card.toPar <= 0 ? 'var(--mech-good-text)' : 'var(--mech-text-dim)' }} data-played-to-par="">
          {card.toPar !== null ? toParWord(card.toPar) : ''}
        </span>
      </span>
    </div>
  );

  const scorecard = (
    <div
      ref={cardRef}
      className="ea-mech-played-cardcol flex min-w-0 flex-col gap-3"
      data-played-card=""
      onKeyDown={e => {
        // The card's keys only: a cell has the focus, no modifier is held.
        if (e.metaKey || e.ctrlKey || e.altKey || !(e.target instanceof HTMLElement) || !e.target.hasAttribute('data-played-cell')) return;
        const key = cardKey(e.key, hole, numbers);
        if (!key) return;
        e.preventDefault();
        if (key.kind === 'strokes') patch({ strokes: key.strokes });
        else {
          select(key.hole);
          cardRef.current?.querySelector<HTMLElement>(`[data-played-cell="${key.hole}"]`)?.focus();
        }
      }}
    >
      {back.length > 0 && (
        <KeySwitch
          options={[{ value: 'front', label: nineLabel('front', front) }, { value: 'back', label: nineLabel('back', back) }]}
          value={nine}
          onChange={which => select(firstOpen(player.holes, which === 'front' ? front : back))}
          label="Which nine"
          size="sm"
          mono
          className="ea-mech-played-nineswitch w-full"
          keyClassName="flex-1"
        />
      )}
      <div className="ea-mech-panel flex flex-col gap-2 rounded-2xl px-2 pb-2 pt-2.5">
        {front.length > 0 && (
          <div className="ea-mech-played-nine" {...(nine !== 'front' ? { 'data-off': '' } : {})}>
            <ScorecardGrid numbers={front} facts={factsOf} holes={player.holes} selected={hole} onSelect={select} total="Out" />
          </div>
        )}
        {back.length > 0 && (
          <div className="ea-mech-played-nine" {...(nine !== 'back' ? { 'data-off': '' } : {})}>
            <ScorecardGrid numbers={back} facts={factsOf} holes={player.holes} selected={hole} onSelect={select} total="In" />
          </div>
        )}
        <dl className="grid grid-cols-4 gap-1.5" data-played-stats="">
          {[
            { label: 'Putts', value: String(stats.putts), colour: 'var(--mech-media-text)', hook: 'putts' },
            { label: 'Fir', value: `${stats.firHit}/${stats.firHoles}`, colour: 'var(--mech-good-text)', hook: 'fir' },
            { label: 'Gir', value: `${stats.girHit}/${stats.girHoles}`, colour: 'var(--mech-gir-text)', hook: 'gir' },
            { label: 'Drops', value: String(stats.drops), colour: 'var(--mech-danger-text)', hook: 'drops' },
          ].map(stat => (
            <div key={stat.label} className={STAT}>
              <dt className="ea-mech-micro truncate text-[9px] max-[359px]:text-[8px]" style={{ letterSpacing: '0.1em' }}>{stat.label}</dt>
              <dd className="ea-mech-readout shrink-0 text-xs" style={{ color: stat.colour }} data-played-stat={stat.hook}>{stat.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );

  return (
    <div data-round-step="scores" data-played-mode={mode} className="ea-mech-played flex flex-col gap-3">
      <div className="ea-mech-played-head">
        <div className="flex min-w-0 flex-col gap-2">
          {players.length > 1 && (
            <PlayerTabs
              tabs={players.map((p, i) => ({
                participantId: p.id,
                name: p.isSelf ? 'You' : p.name.split(' ')[0] || p.name,
                fullName: p.name,
                avatarUrl: p.avatar_url ?? null,
                colour: playerColour(i),
                toPar: playedCard(p.holes, parOf).toPar,
              }))}
              selectedId={player.id}
              onSelect={id => {
                cancelAdvance();
                setPlayerId(id);
              }}
            />
          )}
          {playerBar}
        </div>
        <KeySwitch options={MODES} value={mode} onChange={setMode} label="How to enter the round" size="sm" className="w-full self-end" keyClassName="flex-1" />
      </div>

      {rule && (
        <p className="ea-mech-played-rule ea-mech-played-tray flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-xl px-3 py-2 text-xs text-[color:var(--mech-text-soft)]" data-played-rule={rule.mode}>
          <span className="ea-mech-micro shrink-0" style={{ color: 'var(--mech-media-text)' }}>Putting · {PUTTING_LABEL[rule.mode]}</span>
          <span className="min-w-0" data-played-rule-line="">{puttingInfoLine(rule.mode, rule.gimmeFeet)}{rule.mode === 'gimme' ? ' Each hole starts at 1 putt.' : ''}</span>
        </p>
      )}

      <div className="ea-mech-played-grid">
        {scorecard}
        <div className="ea-mech-played-editorcol flex min-w-0 flex-col gap-3" data-played-editor-col="">
          {mode === 'card' ? (
            <QuickEditor facts={factsOf(hole)} hole={holeData} teeKey={teeKey} onPatch={patch} onPutts={afterPutts} rule={rule} onNext={nextHole(hole, numbers) === null ? null : toNext} />
          ) : (
            <HoleByHole
              key={`${player.id}-${hole}`}
              facts={factsOf(hole)}
              hole={holeData}
              numbers={numbers}
              holes={player.holes}
              parOf={parOf}
              teeKey={teeKey}
              rule={rule}
              onPatch={patch}
              onHole={select}
            />
          )}
        </div>
      </div>
    </div>
  );
}
