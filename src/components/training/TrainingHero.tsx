'use client';

import type { KeyboardEvent } from 'react';
import { Dumbbell, Weight, Timer, Trophy, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import LazyImage from '../LazyImage';
import ProgressRing from './ProgressRing';
import StreakBadge from './StreakBadge';
import { formatVolume, formatDuration } from '@/lib/workouts/summary';
import { parseDateLocal } from '@/lib/formatters';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { isRecentPB } from '@/lib/training/derive';
import { categoryAccent, metricCategory } from './category-colors';
import type { WeeklySummary, LatestPB } from '@/lib/workouts/dashboard';

/**
 * The dashboard's opening card: greeting + avatar, the active-days ring,
 * this week's numbers, the streak, and the latest personal best. One bubble,
 * friendly and legible — values wear ink, color lives on the ring, glyphs,
 * and chips. Zeros render honestly: a brand-new athlete sees "0 workouts"
 * and a nudge, not a dashed apology box.
 */

interface HeroProfile {
  firstName: string | null;
  avatarUrl: string | null;
}

interface TrainingHeroProps {
  profile: HeroProfile | null;
  isOwnProfile: boolean;
  summary: WeeklySummary;
  streak: number;
  /** Distinct training days this week, 0..7 — the ring's fill. */
  activeDays: number;
  pb: LatestPB | null;
  /** Pre-formatted current height/weight (null when unset or privacy-hidden).
   *  When either is present they REPLACE the greeting beside the avatar and are
   *  tappable to open that metric's progress. Both null → greeting fallback. */
  heightDisplay?: string | null;
  weightDisplay?: string | null;
  onOpenMetric?: (key: 'height' | 'weight') => void;
  /** "One wave", phase 2: every number here is a door. This week's numbers open the week; the streak its weeks; the best its own window. */
  onOpenWeek?: () => void;
  onOpenStreak?: () => void;
  onOpenPb?: (metricKey: string) => void;
  /** The unit this athlete's lifts were logged in: what the week's volume reads in for a reader with no lifting unit chosen. */
  loggedUnit?: 'lb' | 'kg';
}

function DeltaGlyph({ now, prior }: { now: number; prior: number }) {
  if (now === prior) return <Minus className="w-3.5 h-3.5 text-faint" aria-label="unchanged" />;
  return now > prior
    ? <TrendingUp className="w-3.5 h-3.5 text-emerald-600" aria-label="up vs last week" />
    : <TrendingDown className="w-3.5 h-3.5 text-red-500" aria-label="down vs last week" />;
}

function Stat({
  icon: Icon, value, label, delta,
}: {
  icon: typeof Dumbbell; value: string; label: string;
  delta: { now: number; prior: number };
}) {
  return (
    <div className="text-center">
      <div className="flex items-center justify-center gap-1.5 mb-1">
        <Icon className="w-4 h-4 text-decor" aria-hidden="true" />
        <span className="text-2xl sm:text-3xl font-bold text-primary tabular-nums whitespace-nowrap">{value}</span>
        <DeltaGlyph now={delta.now} prior={delta.prior} />
      </div>
      <div className="text-xs text-muted uppercase tracking-wide">{label}</div>
    </div>
  );
}

export default function TrainingHero({
  profile, isOwnProfile, summary, streak, activeDays, pb,
  heightDisplay, weightDisplay, onOpenMetric, onOpenWeek, onOpenStreak, onOpenPb, loggedUnit = 'lb',
}: TrainingHeroProps) {
  // The reader's lifting unit (340); not chosen = the unit the lifts were logged in.
  const liftUnit = useLiftUnit().unit ?? loggedUnit;
  const streakBadge = streak > 0 && onOpenStreak ? (
    <button type="button" onClick={onOpenStreak} className="ea-interactive inline-flex min-h-[44px] items-center rounded-full" aria-label={`${streak}-week streak. See the weeks.`} data-training-streak-door="">
      <StreakBadge weeks={streak} />
    </button>
  ) : (
    <StreakBadge weeks={streak} />
  );
  const firstName = profile?.firstName?.trim() || null;
  const greeting = isOwnProfile
    ? `Let's go${firstName ? `, ${firstName}` : ''}!`
    : firstName ? `${firstName}'s training` : 'Training snapshot';
  const accent = categoryAccent(pb ? metricCategory(pb.metricKey) : undefined);
  // Height/weight take the greeting's place when a value exists — for the
  // owner as for a visitor (Convention 52, Oct 25 2026; until then the owner
  // saw empty slots as an add-affordance). An empty slot shows nothing: the
  // profile carries no "add your …" prompt — height and weight are entered in
  // Edit Profile → Body Metrics. A visitor sees values only when present AND
  // visible (API privacy-gated).
  const showBody = Boolean(heightDisplay || weightDisplay);

  return (
    <section className="tr-card tr-pop-in p-5 sm:p-6">
      {/* Greeting row */}
      <div className="flex items-center gap-3 sm:gap-4">
        {profile?.avatarUrl ? (
          <LazyImage
            src={profile.avatarUrl}
            alt={`${firstName ?? 'Athlete'} avatar`}
            className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover shrink-0"
            width={56}
            height={56}
          />
        ) : (
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-brand-soft flex items-center justify-center shrink-0" aria-hidden="true">
            <Dumbbell className="w-6 h-6 text-brand-fg" />
          </div>
        )}
        {showBody ? (
          <div className="min-w-0 flex-1 flex items-center gap-5 sm:gap-8">
            {heightDisplay && (
              <button
                type="button"
                onClick={() => onOpenMetric?.('height')}
                aria-label={`Height ${heightDisplay}. View progress.`}
                className="ea-interactive text-left rounded-xl px-2 -mx-2 py-1"
              >
                <div className="text-2xl sm:text-3xl font-bold tabular-nums leading-none text-primary">
                  {heightDisplay}
                </div>
                <div className="text-xs text-muted uppercase tracking-wide mt-1.5">Height</div>
              </button>
            )}
            {weightDisplay && (
              <button
                type="button"
                onClick={() => onOpenMetric?.('weight')}
                aria-label={`Weight ${weightDisplay}. View progress.`}
                className="ea-interactive text-left rounded-xl px-2 -mx-2 py-1"
              >
                <div className="text-2xl sm:text-3xl font-bold tabular-nums leading-none text-primary">
                  {weightDisplay}
                </div>
                <div className="text-xs text-muted uppercase tracking-wide mt-1.5">Weight</div>
              </button>
            )}
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            <h3 className="text-xl sm:text-2xl font-bold text-primary truncate">{greeting}</h3>
            <p className="text-sm text-muted">This week at a glance</p>
          </div>
        )}
        <div className="shrink-0 hidden sm:block">
          {streakBadge}
        </div>
      </div>
      {/* On phones the badge drops under the greeting so it never squeezes it */}
      {streak > 0 && (
        <div className="mt-3 sm:hidden">
          {streakBadge}
        </div>
      )}

      {/* This week's numbers are ONE door to the week (History → this week's sessions). A div with a button's role:
          the ring and the stats are not phrasing content a <button> may hold. */}
      <div
        {...(onOpenWeek
          ? {
              role: 'button',
              tabIndex: 0,
              onClick: onOpenWeek,
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenWeek();
                }
              },
              'aria-label': 'This week. Open its sessions.',
              className: 'ea-interactive -mx-2 cursor-pointer rounded-2xl px-2 pb-2',
            }
          : {})}
        data-training-week-door={onOpenWeek ? '' : undefined}
      >
      {/* Ring + this-week numbers */}
      <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 sm:items-center">
        <div className="flex flex-col items-center gap-2">
          <ProgressRing
            value={activeDays / 7}
            color="var(--brand-fg)"
            ariaLabel={`Active ${activeDays} of 7 days this week`}
          >
            <span className="text-3xl font-bold text-primary tabular-nums">{activeDays}</span>
            <span className="text-xs text-muted uppercase tracking-wide">of 7 days</span>
          </ProgressRing>
          <span className="text-xs text-muted uppercase tracking-wide">Active days</span>
        </div>
        <Stat
          icon={Dumbbell}
          value={String(summary.workouts)}
          label="Sessions this week"
          delta={{ now: summary.workouts, prior: summary.prior.workouts }}
        />
        <Stat
          icon={Weight}
          value={formatVolume(summary.volumeLbs > 0 ? summary.volumeLbs : 0, liftUnit)}
          label="Volume"
          delta={{ now: summary.volumeLbs, prior: summary.prior.volumeLbs }}
        />
        <Stat
          icon={Timer}
          value={summary.seconds > 0 ? formatDuration(summary.seconds) : '0 min'}
          label="Training time"
          delta={{ now: summary.seconds, prior: summary.prior.seconds }}
        />
      </div>

      {/* A11: training load — minutes × effort over the RATED sessions, and how many that is. */}
      {summary.workouts > 0 && (
        <p className="mt-3 text-sm text-secondary tabular-nums" data-training-load={summary.load} data-training-rated={`${summary.rated}/${summary.workouts}`}>
          {summary.rated > 0 ? (
            <>
              <span className="font-semibold text-primary">Load {summary.load.toLocaleString()}</span> · {summary.rated} of {summary.workouts} rated
            </>
          ) : (
            <>Load — rate how hard a session was when you finish it, and its load shows here.</>
          )}
        </p>
      )}

      </div>

      {/* PB spotlight — the newest all-time best, front and center */}
      <div
        className={`mt-6 flex items-center gap-3 rounded-2xl bg-surface-muted p-4${pb && onOpenPb ? ' ea-interactive cursor-pointer' : ''}`}
        {...(pb && onOpenPb
          ? {
              role: 'button',
              tabIndex: 0,
              onClick: () => onOpenPb(pb.metricKey),
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenPb(pb.metricKey);
                }
              },
              'data-training-pb-door': pb.metricKey,
            }
          : {})}
      >
        <div className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${pb ? accent.chip : 'bg-surface-sunken'}`}>
          <Trophy className={`w-5 h-5 ${pb ? accent.text : 'text-decor'}`} aria-hidden="true" />
        </div>
        {pb ? (
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted uppercase tracking-wide">Latest personal best</span>
              {isRecentPB(pb.recordedAt) && (
                <span className="tr-pop inline-flex rounded-full bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                  New!
                </span>
              )}
            </div>
            {/* The name may wrap; the value never breaks and is never cut. One truncated
                line read "40-Yard Dash · 4...." at 375 px (Dec 10 2026). */}
            {/* The dot sits in the gap before the value; when the value wraps to its own line the
                dot would lead that line, so it hangs left of the value and the box clips it there. */}
            <div className="flex flex-wrap items-baseline gap-x-[1em] overflow-hidden text-lg font-bold text-primary tabular-nums" data-training-pb-line="">
              {/* The spaces keep the line's text "Name · value" for a reader of the text; neither is drawn. */}
              <span className="min-w-0 [overflow-wrap:anywhere]">{pb.label}{' '}</span>
              <span className="relative whitespace-nowrap" data-training-pb-value="">
                <span aria-hidden="true" className="absolute right-full w-[1em] text-center">·</span>
                {' '}
                {pb.valueDisplay}
              </span>
            </div>
            <div className="text-xs text-muted">
              {/* parseDateLocal, not new Date(): recorded_at is a DATE column,
                  and UTC-midnight parsing shows the previous day in the US */}
              {parseDateLocal(pb.recordedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            </div>
          </div>
        ) : (
          <div className="min-w-0">
            <div className="text-xs text-muted uppercase tracking-wide">Latest personal best</div>
            <div className="text-sm text-muted">Log a metric to start chasing PBs.</div>
          </div>
        )}
      </div>
    </section>
  );
}
