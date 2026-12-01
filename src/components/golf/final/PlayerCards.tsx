'use client';

import { useState } from 'react';
import { AvatarImage } from '@/components/OptimizedImage';
import { ChevronDownIcon } from '@/components/golf/scoring/icons';
import { getInitials } from '@/lib/formatters';
import { statFraction, type PreviewPlayer } from '@/lib/golf/final-preview';
import { playerColour } from '@/lib/golf/player-colour';
import NineGrid from './NineGrid';

/**
 * The players of the final preview (Tom's spec, Nov 30 2026 — D): one line
 * per player that opens in place onto that player's card and stats.
 *
 *  - The poster's card is open when the step loads; one card is open at a
 *    time; a tap on the open line closes it.
 *  - A solo round: the one card is always open and has no chevron.
 *  - A player with no hole played: a line with no numbers and no chevron; it
 *    does not open.
 *  - Players are in the order given (the poster first), never ranked.
 * The open and close motion is the fold in globals.css (`.ea-mech-final-fold`).
 */
export function Stat({ value, label, colour, hook }: { value: string; label: string; colour: string; hook: string }) {
  return (
    <div className="ea-mech-recess flex h-[46px] min-w-0 flex-col items-center justify-center rounded-xl" data-final-stat={hook}>
      <span className="ea-mech-readout max-w-full truncate text-[15px] leading-5" style={{ color: colour }}>{value}</span>
      <span className="ea-mech-micro !text-[8px] !leading-3 !tracking-[0.12em]">{label}</span>
    </div>
  );
}

function Card({ player }: { player: PreviewPlayer }) {
  return (
    <div className="flex flex-col gap-2.5 px-3 pb-3.5">
      {player.nines.map(nine => (
        <NineGrid key={nine.label} nine={nine} playerName={player.name} />
      ))}
      {player.stats && (
        <div className="grid grid-cols-4 gap-1.5" data-final-stats="">
          <Stat hook="putts" label="Putts" value={String(player.stats.putts)} colour="var(--mech-media-text)" />
          <Stat hook="fir" label="Fir" value={statFraction(player.stats.firHit, player.stats.firHoles)} colour="var(--mech-good-text)" />
          <Stat hook="gir" label="Gir" value={statFraction(player.stats.girHit, player.stats.girHoles)} colour="var(--mech-upload-text)" />
          <Stat hook="drops" label="Drops" value={String(player.stats.drops)} colour="var(--mech-danger-text)" />
        </div>
      )}
    </div>
  );
}

export default function PlayerCards({ players, solo }: { players: readonly PreviewPlayer[]; solo: boolean }) {
  const first = players[0];
  const [openId, setOpenId] = useState<string | null>(first?.opens ? first.id : null);

  return (
    <section aria-label="Players" className="ea-mech-final-panel ea-mech-final-players ea-mech-scroll rounded-[18px]" data-final-players="">
      {players.map((p, i) => {
        const pinned = solo && p.opens;
        const open = pinned || (p.opens && openId === p.id);
        const colour = playerColour(p.index);
        const line = (
          <>
            <span className="inline-flex shrink-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${colour}` }}>
              <AvatarImage src={p.avatarUrl ?? undefined} alt="" size={36} fallbackInitials={getInitials(p.name)} />
            </span>
            <span className="min-w-0 truncate text-[15px] font-semibold text-[color:var(--mech-text)]" data-final-player-name="">{p.name}</span>
            {p.thru !== null && (
              <span className="ea-mech-final-thru ea-mech-readout shrink-0 rounded-md px-1.5 text-[8px] uppercase leading-4 tracking-[0.08em]" data-final-thru="">Thru {p.thru}</span>
            )}
            <span className="ml-auto flex shrink-0 items-baseline gap-2">
              {p.toPar !== null && (
                <span className="ea-mech-readout text-[20px] leading-6" style={p.atOrUnderPar ? { color: 'var(--mech-good)' } : undefined} data-final-to-par="">{p.toPar}</span>
              )}
              {p.strokes !== null && (
                <span className="ea-mech-readout text-[13px] font-medium !text-[color:var(--mech-text-soft)]" data-final-strokes="">{p.strokes}</span>
              )}
            </span>
            {p.opens && !pinned && (
              <span aria-hidden="true" className="ea-mech-final-chevron shrink-0 text-[color:var(--mech-final-dim)]" data-open={open ? '' : undefined}>
                <ChevronDownIcon size={16} />
              </span>
            )}
          </>
        );
        const lineClass = 'flex h-[60px] w-full min-w-0 items-center gap-2.5 pl-3.5 pr-3 text-left';
        const cardId = `final-card-${p.id}`;
        return (
          <div key={p.id} className={i > 0 ? 'ea-mech-final-rule' : undefined} data-final-player={p.id} data-final-open={open ? '' : undefined}>
            {p.opens && !pinned ? (
              <button
                type="button"
                className={`ea-mech-final-line ${lineClass}`}
                aria-expanded={open}
                aria-controls={cardId}
                onClick={() => setOpenId(open ? null : p.id)}
                data-final-player-line=""
              >
                {line}
              </button>
            ) : (
              <div className={lineClass} data-final-player-line="">{line}</div>
            )}
            {p.opens && (
              <div id={cardId} className="ea-mech-final-fold" data-open={open ? '' : undefined} aria-hidden={open ? undefined : true}>
                <div className="ea-mech-final-fold-in">
                  <Card player={p} />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
