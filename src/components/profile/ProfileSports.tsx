'use client';

/**
 * Sports on the profile (profile quick fixes, PR 3 — Oct 14 2026). ONE
 * section for all three routes (own /athlete, /athlete/[id], /u/[username]):
 * every sport the person has, in the reader's order — PINNED sports first as
 * large cards, the rest as the compact rows the strip used to draw. The owner
 * pins / unpins and moves pinned cards; a viewer sees the same list and order
 * with no controls. No sport at all: the owner gets a prompt to add sports,
 * a viewer gets nothing. Golf gets no special treatment — a card renders for
 * every active sport, with "No stats yet" when there is nothing to show.
 *
 * Keeps `id="sports"`, the "{Sport} stats" button names and the row shape —
 * the e2e specs (skill-cards-mobile, stats-hub-mobile, equipment) rely on
 * them. The pin controls are SIBLINGS of the stats button, never nested.
 *
 * THE SPORT PLATE (after-the-round spec, Dec 10 2026 — D6, A14, H3). A pinned
 * sport is one recessed plate in the mechanical dialect, the same for every
 * sport:
 *   line 1 — the whole line opens the sport's profile: icon, name, the
 *            sport's headline number in mono with its label and the
 *            provenance tick, a chevron. Golf's reads "7.4 HCP EST"; a sport
 *            with no headline says its progress or "No stats yet".
 *   line 2 — the owner's: the sport's own page keys (the adapter's
 *            `getNavLinks()` — golf: Rounds and Trends; a stat-line sport:
 *            its games and Trends), then the move keys and the PIN SWITCH
 *            (gold when on). Same write, same "Pins are full".
 * A visitor sees line 1 only, as before (the keys' pages are the owner's).
 * The quick-link chips that used to sit above this section are these keys.
 * Nothing here names a sport: the plate is filled from the skill card and
 * the adapter, so the next sport gets it for free.
 */

import { useState } from 'react';
import Link from 'next/link';
import { getSportAdapter } from '@/lib/sports';
import { getSportDefinition } from '@/lib/sports/SportRegistry';
import type { SkillProvenance, SportSkillCard } from '@/lib/sports/server/types';
import PinSwitch from '@/components/mech/PinSwitch';
import { provenanceIcon } from '../SportSkillCards';
import { useToast } from '../Toast';
import FaIcon from '@/components/FaIcon';
import { faChevronDown } from '@/lib/icons/fa/chevron-down';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faChevronUp } from '@/lib/icons/fa/chevron-up';
import { sportIcon } from '@/lib/sports/sport-icons';

interface ProfileSportsProps {
  /** Already in pinned-then-rest order (the reader's). */
  cards: SportSkillCard[];
  isOwner: boolean;
  /** Opens the Stats hub on this sport's layer. */
  onOpenSport: (sportKey: string) => void;
  /** Owner: the PATCH answered with fresh cards. */
  onCardsChange?: (cards: SportSkillCard[]) => void;
}

const PROVENANCE_TITLE: Record<SkillProvenance, string> = {
  sanctioned: 'Recorded in a sanctioned competition — the strongest verification tier',
  league_verified: 'Entered and verified by the competition owner',
  club_recorded: 'Recorded by team staff — not yet league-verified',
  tracked: 'Calculated from logged activity on Edge Athlete',
  imported: 'Imported historical record — labeled, not verified here',
  entered: 'Entered by the athlete — not verified',
};

type PinChange = { kind: 'pin'; key: string } | { kind: 'unpin'; key: string } | { kind: 'move'; key: string; position: number };

/** The sport's own pages, as short key names: "View all rounds" → "Rounds". */
function pageKeys(sportKey: SportSkillCard['sportKey']): { href: string; label: string }[] {
  try {
    return getSportAdapter(sportKey).getNavLinks().map(link => {
      const short = link.label.replace(/^view all /i, '');
      return { href: link.href, label: short.charAt(0).toUpperCase() + short.slice(1) };
    });
  } catch {
    // An adapter-less or unregistered sport has no pages of its own.
    return [];
  }
}

export default function ProfileSports({ cards, isOwner, onOpenSport, onCardsChange }: ProfileSportsProps) {
  const { showError } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const pinned = cards.filter(c => c.pinned);
  const rest = cards.filter(c => !c.pinned);
  const canControl = isOwner && !!onCardsChange;

  const change = async (c: PinChange) => {
    if (busy) return;
    setBusy(c.key);
    try {
      const res = await fetch('/api/sport-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(c.kind === 'move' ? { sport: c.key, pinned: true, position: c.position } : { sport: c.key, pinned: c.kind === 'pin' }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 && data?.code === 'pin_cap') {
        showError('Pins are full', `You can pin up to ${data.max} sports. Unpin one first.`);
        return;
      }
      if (!res.ok) throw new Error(data?.error || 'Could not update your sports');
      onCardsChange?.(data.skillCards ?? cards);
    } catch (e) {
      showError('Error', e instanceof Error ? e.message : 'Could not update your sports');
    } finally {
      setBusy(null);
    }
  };

  // No sport → nothing, for the owner as for a viewer (Convention 52): the
  // profile carries no "add your …" prompt; sports are added in Edit Profile
  // → Sports (the pencil, the header menu, ?edit=sport).
  if (cards.length === 0) return null;

  const headlineOf = (card: SportSkillCard, large: boolean) =>
    card.headline ? (
      <span className="flex items-baseline gap-1.5 min-w-0">
        <span className={`ea-mech-readout ${large ? 'text-[22px]' : 'text-base'} leading-none`}>{card.headline.value}</span>
        <span className="ea-mech-micro truncate">{card.headline.label}</span>
        <FaIcon icon={provenanceIcon(card.headline.provenance)} className="text-[10px]" style={{ color: card.headline.provenance === 'entered' || card.headline.provenance === 'imported' ? 'var(--mech-label)' : 'var(--mech-accent-light)' }} title={PROVENANCE_TITLE[card.headline.provenance]} />
      </span>
    ) : card.progress ? (
      <span className="ea-mech-micro">{card.progress.count} of {card.progress.needed} {card.progress.label}</span>
    ) : (
      <span className="ea-mech-micro">{card.state === 'empty' ? 'No stats yet' : 'View stats'}</span>
    );

  const pinButton = (card: SportSkillCard) =>
    canControl ? (
      <PinSwitch
        on={card.pinned}
        onToggle={() => change({ kind: card.pinned ? 'unpin' : 'pin', key: card.sportKey })}
        disabled={busy === card.sportKey}
        label={`${card.pinned ? 'Unpin' : 'Pin'} ${card.sportLabel}`}
        data-sport-pin={card.sportKey}
      />
    ) : null;

  // One or two pinned sports: each plate is one row on a large screen (the
  // keys and the pin on the right). From three: two plates per row, stacked inside.
  const wide = pinned.length < 3;

  return (
    <section id="sports" aria-label="Sports" className="ea-mech space-y-3 bg-transparent">
      {pinned.length > 0 && (
        <div className={`grid grid-cols-1 gap-3 ${wide ? '' : 'lg:grid-cols-2'}`} data-sports-pinned="">
          {pinned.map((card, i) => {
            const def = getSportDefinition(card.sportKey);
            const keys = canControl && card.enabled ? pageKeys(card.sportKey) : [];
            return (
              <div key={card.sportKey} className={`ea-mech-recess rounded-2xl p-1.5 flex flex-col ${wide ? 'lg:flex-row lg:items-center' : ''}`} data-sport-card={card.sportKey} data-sport-pinned="">
                {/* Line 1: the sport's profile. */}
                {card.enabled ? (
                  <button type="button" onClick={() => onOpenSport(card.sportKey)} className="ea-mech-btn flex min-h-[52px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 text-left" aria-label={`${card.sportLabel} stats`} data-sport-plate-open="">
                    <FaIcon icon={sportIcon(def.sport_key)} className="w-5 shrink-0 text-center text-lg" style={{ color: 'var(--mech-accent-light)' }} />
                    <span className="min-w-0 shrink truncate text-base font-bold" style={{ color: 'var(--mech-text)' }}>{card.sportLabel}</span>
                    <span className="ml-auto flex min-w-0 items-center gap-2">
                      {headlineOf(card, true)}
                      <FaIcon icon={faChevronRight} className="shrink-0 text-xs" style={{ color: 'var(--mech-chevron)' }} />
                    </span>
                  </button>
                ) : (
                  <div className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 px-2.5">
                    <FaIcon icon={sportIcon(def.sport_key)} className="w-5 shrink-0 text-center text-lg" style={{ color: 'var(--mech-accent-light)' }} />
                    <span className="min-w-0 truncate text-base font-bold" style={{ color: 'var(--mech-text)' }}>{card.sportLabel}</span>
                    <span className="ea-mech-micro ml-auto">Stats coming soon</span>
                  </div>
                )}
                {/* Line 2, the owner's: the sport's page keys, the move keys, the pin switch. */}
                {canControl && (
                  <div className={`flex items-center gap-1.5 px-1 ${wide ? 'lg:shrink-0 lg:pl-2' : ''}`} data-sport-plate-keys="">
                    {keys.map(link => (
                      <Link key={link.href} href={link.href} className="ea-mech-panel ea-mech-btn inline-flex h-10 items-center rounded-xl px-3.5 text-[13px] font-semibold" style={{ color: 'var(--mech-text)' }} data-sport-plate-key={link.label}>
                        {link.label}
                      </Link>
                    ))}
                    <span className="ml-auto flex items-center">
                      {pinned.length > 1 && (
                        <>
                          <button type="button" onClick={() => change({ kind: 'move', key: card.sportKey, position: i })} disabled={i === 0 || busy === card.sportKey} className="ea-mech-btn inline-flex h-11 w-9 items-center justify-center rounded-lg disabled:opacity-40" style={{ color: 'var(--mech-text-soft)' }} aria-label={`Move ${card.sportLabel} up`}>
                            <FaIcon icon={faChevronUp} className="text-xs" />
                          </button>
                          <button type="button" onClick={() => change({ kind: 'move', key: card.sportKey, position: i + 2 })} disabled={i === pinned.length - 1 || busy === card.sportKey} className="ea-mech-btn inline-flex h-11 w-9 items-center justify-center rounded-lg disabled:opacity-40" style={{ color: 'var(--mech-text-soft)' }} aria-label={`Move ${card.sportLabel} down`}>
                            <FaIcon icon={faChevronDown} className="text-xs" />
                          </button>
                        </>
                      )}
                      {pinButton(card)}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {rest.length > 0 && (
        <div className="ea-mech-recess rounded-2xl overflow-hidden" data-sports-rest="">
          {rest.map((card, i) => {
            const def = getSportDefinition(card.sportKey);
            // An unpinned sport keeps its page keys too (the owner's): the
            // old chips never depended on a pin, so neither do these.
            const keys = canControl && card.enabled ? pageKeys(card.sportKey) : [];
            return (
              <div key={card.sportKey} style={i > 0 ? { borderTop: '1px solid var(--mech-hairline)' } : undefined} data-sport-card={card.sportKey}>
              <div className="flex items-center">
                {card.enabled ? (
                  <button
                    type="button"
                    onClick={() => onOpenSport(card.sportKey)}
                    className="ea-mech-btn flex-1 flex items-center gap-3 px-4 py-3 text-left min-h-[48px] min-w-0"
                    aria-label={`${card.sportLabel} stats`}
                  >
                    <FaIcon icon={sportIcon(def.sport_key)} className="w-5 text-center shrink-0" style={{ color: 'var(--mech-accent-light)' }} />
                    <span className="text-sm font-semibold shrink-0" style={{ color: 'var(--mech-text)' }}>{card.sportLabel}</span>
                    <span className="ml-auto flex items-center gap-1.5 min-w-0">
                      {headlineOf(card, false)}
                      <FaIcon icon={faChevronRight} className="text-xs shrink-0" style={{ color: 'var(--mech-chevron)' }} />
                    </span>
                  </button>
                ) : (
                  <div className="flex-1 flex items-center gap-3 px-4 py-3 min-h-[48px] min-w-0">
                    <FaIcon icon={sportIcon(def.sport_key)} className="w-5 text-center shrink-0" style={{ color: 'var(--mech-accent-light)' }} />
                    <span className="text-sm font-semibold shrink-0" style={{ color: 'var(--mech-text)' }}>{card.sportLabel}</span>
                    <span className="ea-mech-micro ml-auto">Stats coming soon</span>
                  </div>
                )}
                {canControl && <span className="pr-1">{pinButton(card)}</span>}
              </div>
              {keys.length > 0 && (
                <div className="flex items-center gap-1.5 px-3 pb-2.5" data-sport-plate-keys="">
                  {keys.map(link => (
                    <Link key={link.href} href={link.href} className="ea-mech-panel ea-mech-btn inline-flex h-10 items-center rounded-xl px-3.5 text-[13px] font-semibold" style={{ color: 'var(--mech-text)' }} data-sport-plate-key={link.label}>
                      {link.label}
                    </Link>
                  ))}
                </div>
              )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
