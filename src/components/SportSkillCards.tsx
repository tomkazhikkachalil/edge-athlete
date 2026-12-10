'use client';

/**
 * The profile's "Sports" section: one card per sport the athlete plays, each
 * leading with that sport's native skill metric (golf → the computed
 * handicap estimate, team sports → level played) plus stat tiles and
 * declared details.
 *
 * Purely presentational over `SportSkillCard[]` — all sport-specific logic
 * lives in the server modules (`src/lib/sports/server/`). Every metric
 * carries provenance, rendered deliberately loudly (Tom's call): Tracked =
 * calculated from real activity in the app; Self-reported = the athlete
 * typed it. The two must never read as the same kind of number — the same
 * anti-conflation rule as "Handicap est." vs "Official index
 * (self-reported)".
 *
 * `/u/[username]` passes `initialCards` from its aggregate payload and
 * ALWAYS `isOwner={false}` (that page renders even the owner as a visitor,
 * and its payload is CDN-cached viewer-independent). The /athlete routes
 * omit `initialCards` and this component fetches
 * `/api/profile/[id]/skill-cards` itself.
 */

import { PROVENANCE_LABEL, PROVENANCE_TITLE } from '@/lib/sports/provenance-copy';
import SectionInfo from '@/components/SectionInfo';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getSportDefinition } from '@/lib/sports/SportRegistry';
import type {
  SkillProvenance,
  SkillTile,
  SportSkillCard,
} from '@/lib/sports/server/types';
import SportSettingsRow from './SportSettingsRow';
import { skillGauge } from './sports/skill-gauges';
import FaIcon from '@/components/FaIcon';
import { faMedal } from '@/lib/icons/fa/medal';
import { faBoxArchive } from '@/lib/icons/fa/box-archive';
import { faCircleCheck } from '@/lib/icons/fa/circle-check';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { faUserPen } from '@/lib/icons/fa/user-pen';
import type { FaIconDef } from '@/lib/icons/fa-icon';
import { sportIcon } from '@/lib/sports/sport-icons';

interface SportSkillCardsProps {
  profileId: string;
  isOwner: boolean;
  /** When provided (the /u/ aggregate), no client fetch happens. */
  initialCards?: SportSkillCard[];
  /** Owner-only: opens the competitive-details editor. With no cards to
   *  show, the owner gets an add-affordance card instead of nothing (the
   *  training-hero empty-slot pattern) — visitors still get nothing. */
  onAddDetails?: () => void;
  /** Section anchor id. Override when embedding a second instance on a page
   *  that already carries the profile-body `#sports` section. */
  sectionId?: string;
  /**
   * The Sports tab (Nov 2026): every card is a door. `href` opens the
   * sport's profile; `onOpen` opens what the sport still keeps on the tab
   * (golf, track — until their profiles land). Null: the card is not a door.
   */
  door?: (card: SportSkillCard) => { href: string } | { onOpen: () => void } | null;
}

// The ladder's words live in src/lib/sports/provenance-copy.ts (pure) so the
// Official log and /help/verified-stats say exactly the same thing.
const OFFICIAL: Set<SkillProvenance> = new Set(['sanctioned', 'league_verified', 'club_recorded']);

export function provenanceIcon(provenance: SkillProvenance): FaIconDef {
  if (OFFICIAL.has(provenance)) return faShieldHalved;
  if (provenance === 'tracked') return faCircleCheck;
  if (provenance === 'imported') return faBoxArchive;
  return faUserPen;
}

export function ProvenanceChip({ provenance }: { provenance: SkillProvenance }) {
  const strong = OFFICIAL.has(provenance) || provenance === 'tracked';
  return (
    <span
      title={PROVENANCE_TITLE[provenance]}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
        strong ? 'bg-brand-soft text-brand-fg-strong' : 'bg-surface-muted text-muted'
      }`}
    >
      <FaIcon icon={provenanceIcon(provenance)} />
      {PROVENANCE_LABEL[provenance]}
    </span>
  );
}

/**
 * The card stays the VERIFIED record (Tom, Nov 14 2026): when its tiles are official lines only, the athlete's own posted
 * games are not in them — said here, so a smaller count than the Stats tab's is explained, not a mistake.
 */
export function SelfPostedNote({ games, where }: { games: number | undefined; where: 'profile' | 'stats' }) {
  if (!games || games <= 0) return null;
  return (
    <p className="mt-2 text-xs text-muted" data-skill-self-posted={games}>
      Verified games only. +{games} self-posted {games === 1 ? 'game' : 'games'} {where === 'stats' ? 'counted in the breakdown' : 'in the sport\'s profile'}.
    </p>
  );
}

export function TileGrid({ tiles }: { tiles: SkillTile[] }) {
  if (tiles.length === 0) return null;
  return (
    // 2-up below sm: three narrow columns wrap labels into the values.
    <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4">
      {tiles.map(tile => (
        <div key={tile.label} className="text-center">
          <span className="block text-2xl font-bold text-primary">{tile.value}</span>
          <span
            className="text-xs text-muted inline-flex items-center gap-1"
            title={PROVENANCE_TITLE[tile.provenance]}
          >
            {tile.label}
            <FaIcon icon={provenanceIcon(tile.provenance)} className={`${
                tile.provenance === 'entered' || tile.provenance === 'imported'
                  ? ''
                  : 'text-brand-fg'
              } text-[10px]`} />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * The card's body in the mechanical dialect (after-the-round spec, Dec 10
 * 2026 — D7), ONE layout for every sport: the sport as a label, a lamp that
 * says where the headline comes from ("TRACKED · 7 RDS" — lit for tracked and
 * official numbers, unlit for self-reported and imported ones), the sport's
 * gauge or its headline as a large readout, the tiles as readouts, and the
 * door's key. On a large screen it is one row.
 */
function CardBody({ card, doorLabel }: { card: SportSkillCard; doorLabel: string | null }) {
  const sportDef = getSportDefinition(card.sportKey);
  const gauge = skillGauge(card);
  const lit = card.headline ? OFFICIAL.has(card.headline.provenance) || card.headline.provenance === 'tracked' : false;
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="ea-mech-micro flex min-w-0 items-center gap-2">
          <FaIcon icon={sportIcon(sportDef.sport_key)} />
          <span className="truncate">{card.sportLabel}</span>
        </h2>
        {card.headline && (
          <span className="inline-flex min-w-0 items-center gap-1.5" title={PROVENANCE_TITLE[card.headline.provenance]} data-skill-lamp={card.headline.provenance}>
            <span aria-hidden="true" className="inline-block h-[7px] w-[7px] shrink-0 rounded-full" style={lit ? { backgroundColor: 'var(--mech-good)', boxShadow: '0 0 8px var(--mech-good-glow)' } : { backgroundColor: 'var(--mech-lamp-off)' }} />
            <span className="ea-mech-micro truncate">
              {PROVENANCE_LABEL[card.headline.provenance]}
              {card.headline.detail ? ` ${card.headline.detail}` : ''}
            </span>
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-5">
        {card.state === 'empty' && (
          <p className="ea-mech-micro">No stats yet</p>
        )}

        {card.headline && (gauge ? (
          <div className="flex justify-center lg:shrink-0" data-skill-gauge="">{gauge}</div>
        ) : (
          <div className="flex items-baseline gap-2 flex-wrap lg:shrink-0" data-skill-headline="">
            <span className="ea-mech-readout text-[30px] leading-none">{card.headline.value}</span>
            <span className="ea-mech-micro">{card.headline.label}</span>
          </div>
        ))}

        {card.progress && (
          <div className="min-w-0 lg:flex-1">
            <p className="text-sm font-medium" style={{ color: 'var(--mech-text-soft)' }}>
              {card.progress.count} of {card.progress.needed} {card.progress.label}
            </p>
            <div className="mt-2 h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--mech-progress-empty)' }}>
              <div
                className="h-full rounded-full"
                style={{
                  backgroundColor: 'var(--mech-accent-light)',
                  width: `${Math.min(100, Math.round((card.progress.count / card.progress.needed) * 100))}%`,
                }}
              />
            </div>
            {card.progress.hint && <p className="mt-2 text-xs" style={{ color: 'var(--mech-label)' }}>{card.progress.hint}</p>}
          </div>
        )}

        {card.tiles.length > 0 && (
          <div className="grid min-w-0 grid-cols-3 gap-2 lg:flex-1" data-skill-tiles="">
            {card.tiles.map(tile => (
              <div key={tile.label} className="ea-mech-recess min-w-0 rounded-xl px-2.5 py-2.5 text-center" title={PROVENANCE_TITLE[tile.provenance]}>
                <span className="ea-mech-readout block truncate text-[20px] leading-none">{tile.value}</span>
                <span className="ea-mech-micro mt-1.5 flex items-center justify-center gap-1 !text-[9px] !tracking-[0.04em]">
                  <span className="truncate">{tile.label}</span>
                  <FaIcon icon={provenanceIcon(tile.provenance)} className="shrink-0 text-[9px]" style={{ color: tile.provenance === 'entered' || tile.provenance === 'imported' ? 'var(--mech-label)' : 'var(--mech-accent-light)' }} />
                </span>
              </div>
            ))}
          </div>
        )}

        {doorLabel && (
          <span className="ea-mech-panel inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold" style={{ color: 'var(--mech-text)' }} data-skill-open="">
            {doorLabel} <span aria-hidden="true">→</span>
          </span>
        )}
      </div>

      <SelfPostedNote games={card.selfPostedGames} where="profile" />

      <SportSettingsRow items={card.entered} className="mt-3 px-0 pb-0" />
    </>
  );
}

export default function SportSkillCards({
  profileId,
  isOwner,
  initialCards,
  onAddDetails,
  sectionId = 'sports',
  door,
}: SportSkillCardsProps) {
  const [cards, setCards] = useState<SportSkillCard[]>(initialCards ?? []);
  // The add-affordance must wait for the fetch to settle, or it would flash
  // at every owner while their real cards load.
  const [loaded, setLoaded] = useState(initialCards !== undefined);

  useEffect(() => {
    if (initialCards) return;
    let cancelled = false;
    fetch(`/api/profile/${profileId}/skill-cards`)
      .then(res => (res.ok ? res.json() : null))
      .then(body => {
        if (cancelled) return;
        if (body?.skillCards) setCards(body.skillCards);
        setLoaded(true);
      })
      .catch(() => {
        // A profile section that can't load renders nothing rather than an
        // error card (the OrgMembershipsStrip convention). `loaded` stays
        // false on purpose: no data is not the same as no sports.
      });
    return () => {
      cancelled = true;
    };
  }, [profileId, initialCards]);

  if (cards.length === 0) {
    if (!isOwner || !loaded || !onAddDetails) return null;
    return (
      <section id={sectionId} aria-label="Sports">
        {/* A div, not one big button: the (i) is a button of its own and a
            button never nests in a button. The door is the Add details button. */}
        <div className="mt-4 bg-surface rounded-xl shadow-sm border border-dashed border-border p-4">
          <SectionInfo
            as="h2"
            heading={<><FaIcon icon={faMedal} />Sports</>}
            label="Sports"
            headingClassName="text-sm font-semibold text-secondary flex items-center gap-2"
            dense
            trailing={
              <button
                type="button"
                onClick={onAddDetails}
                className="ea-interactive inline-flex min-h-[44px] items-center rounded-lg border border-border-strong px-3 text-sm font-semibold text-primary"
              >
                Add details
              </button>
            }
          >
            <p>
              Add your competitive details — level, team, league — and they show here
              alongside stats tracked from your activity.
            </p>
          </SectionInfo>
        </div>
      </section>
    );
  }

  return (
    <section id={sectionId} aria-label="Sports" className="ea-mech bg-transparent">
      {cards.map(card => {
        const shell = 'mt-4 ea-mech-recess rounded-2xl p-4';
        const way = door?.(card) ?? null;
        const body = <CardBody card={card} doorLabel={way ? `Open ${card.sportLabel}` : null} />;
        if (way) {
          return 'href' in way ? (
            <Link key={card.sportKey} href={way.href} className={`block ea-mech-btn ${shell}`} aria-label={`Open ${card.sportLabel}`} data-sport-profile-door={card.sportKey}>
              {body}
            </Link>
          ) : (
            <div key={card.sportKey} role="button" tabIndex={0} onClick={way.onOpen} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); way.onOpen(); } }} className={`cursor-pointer ea-mech-btn ${shell}`} aria-label={`Open ${card.sportLabel}`} data-sport-layer-door={card.sportKey}>
              {body}
            </div>
          );
        }
        return isOwner && card.detailHref ? (
          <Link key={card.sportKey} href={card.detailHref} className={`block ea-mech-btn ${shell}`}>
            {body}
          </Link>
        ) : (
          <div key={card.sportKey} className={shell}>
            {body}
          </div>
        );
      })}
    </section>
  );
}
