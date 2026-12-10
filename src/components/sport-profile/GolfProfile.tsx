'use client';

/**
 * Golf's sport profile ("one wave", phase 3 — docs/specs/sport-profile.md):
 * Career → Season (the calendar year) → Round → Hole, on the sport profile's
 * own page, tabs and addresses (`?season=2026&game=round:<id>&hole=7`). Every
 * step down is a link, so Back walks up. The numbers come folded from the
 * server (a hidden round counts and is never listed for anyone else); a
 * season's holes are read once, when a season is opened.
 *
 * The after-the-round spec (Dec 10 2026 — D8 to D13): the pages wear the
 * mechanical dialect. The career has two depths — the OVERVIEW (a bare link)
 * and DETAILS (`?depth=details`); a course has its own page
 * (`?course=<key>`); every page leads with a drill trail. What each number
 * counts, who may see a round, and every address that existed are unchanged.
 */
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Flag } from 'lucide-react';
import SectionEmptyState from '@/components/SectionEmptyState';
import InfoToggle from '@/components/mech/InfoToggle';
import DrillTrail from '@/components/mech/DrillTrail';
import ExpandableSection from '@/components/mech/ExpandableSection';
import Readout from '@/components/mech/Readout';
import HandicapDial from '@/components/golf/HandicapDial';
import ScoreMark from '@/components/golf/scoring/ScoreMark';
import RivalsPanel from '@/components/play/RivalsPanel';
import GolfBreakdown from '@/components/stats/GolfBreakdown';
import { formatHandicapIndex } from '@/lib/golf/handicap';
import { toneTextVar, toneVar, type ScoreMarkKind, type ScoreTone } from '@/lib/golf/score-card';
import { recordLine } from '@/lib/play/versus';
import type { RivalsView } from '@/lib/play/rivals';
import { golfSeasonOf, holesOfKind, SCORE_KINDS, toParText, type GolfHoleRow, type GolfMedia, type GolfRoundListed, type GolfTotals, type ScoreKind } from '@/lib/sport-profile/golf-rules';
import { sportViewSearch, type SportView } from '@/lib/sport-profile/view';
import GolfCourseLevel from './golf/CourseLevel';
import GolfRoundLevel from './golf/RoundLevel';
import { Chevron, day, door, key, MechTable, one, RoundRow, Spark, StatCluster } from './golf/parts';
import { pctText } from '@/lib/sport-profile/golf-rules';
import type { GolfProfileData } from './types';

interface Props {
  profileId: string;
  data: GolfProfileData;
  view: SportView;
  /** The sport profile's own path (no query). */
  basePath: string;
}

const isKind = (v: string | null): v is ScoreKind => SCORE_KINDS.some(k => k.id === v);
const roundKey = (id: string) => `round:${id}`;

/** A score kind in the one score language: its colour and the paper card's mark. */
const KIND_LOOK: Record<ScoreKind, { tone: ScoreTone; mark: ScoreMarkKind }> = {
  eagle: { tone: 'great', mark: 'double-circle' },
  birdie: { tone: 'good', mark: 'circle' },
  par: { tone: 'good', mark: 'none' },
  bogey: { tone: 'text', mark: 'square' },
  double: { tone: 'warn', mark: 'double-square' },
};

function totalsCells(t: GolfTotals, best: ReactNode): ReactNode[] {
  return [t.rounds, one(t.avg18), toParText(t.toPar18), best, pctText(t.fairways), pctText(t.greens), one(t.putts18)];
}

export type GolfHoles = { year: string; state: 'loading' | 'error' } | { year: string; state: 'ready'; byRound: Record<string, GolfHoleRow[]>; media: GolfMedia[]; official: string[] };
export type GolfHref = (v: Partial<SportView>) => string;

export default function GolfProfile({ profileId, data, view, basePath }: Props) {
  const roundId = view.game?.startsWith('round:') ? view.game.slice(6) : null;
  const round = roundId ? data.rounds.find(r => r.id === roundId) ?? null : null;
  const year = view.season ?? (round ? golfSeasonOf(round.date) : null);
  const href: GolfHref = v => `${basePath}${sportViewSearch(v)}`;

  // A season's holes, read once when a season (or anything under it) is open.
  const [holes, setHoles] = useState<GolfHoles | null>(null);
  if (year && holes?.year !== year) setHoles({ year, state: 'loading' });
  useEffect(() => {
    if (!year) return;
    let cancelled = false;
    fetch(`/api/profile/${profileId}/sport-profile?sport=golf&holes=${year}`, { credentials: 'include' })
      .then(async r => {
        if (!r.ok) throw new Error(String(r.status));
        return (await r.json()) as { holes?: Record<string, GolfHoleRow[]>; media?: GolfMedia[]; official?: string[] };
      })
      .then(body => { if (!cancelled) setHoles({ year, state: 'ready', byRound: body.holes ?? {}, media: body.media ?? [], official: body.official ?? [] }); })
      .catch(() => { if (!cancelled) setHoles({ year, state: 'error' }); });
    return () => { cancelled = true; };
  }, [profileId, year]);
  const byRound = holes?.state === 'ready' && holes.year === year ? holes.byRound : null;
  const media = holes?.state === 'ready' && holes.year === year ? holes.media : [];
  const official = holes?.state === 'ready' && holes.year === year ? holes.official : [];
  const holesNote = holes?.state === 'error'
    ? <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }} role="alert">The scorecards could not be loaded. Check your connection and try again.</p>
    : <div className="min-h-[20vh]" aria-busy="true" data-golf-holes-loading="" />;

  if (data.rounds.length === 0 && data.career.rounds === 0) {
    return <SectionEmptyState icon={Flag} title="No golf rounds yet" body="This fills in on its own: every round played or posted adds its score, its holes and its numbers here." />;
  }

  // ── Round and Hole ──────────────────────────────────────────────────────────
  if (roundId) {
    return <GolfRoundLevel round={round} roundId={roundId} year={year} hole={view.hole} card={round ? byRound?.[round.id] ?? null : null} media={media} official={official} holesNote={holesNote} canEdit={data.can_edit} href={href} basePath={basePath} />;
  }

  // ── A course's history ──────────────────────────────────────────────────────
  if (view.course) {
    return <GolfCourseLevel profileId={profileId} courseKey={view.course} data={data} href={href} basePath={basePath} />;
  }

  // ── Season ──────────────────────────────────────────────────────────────────
  if (year) {
    const season = data.seasons.find(s => s.year === year) ?? null;
    const log = data.rounds.filter(r => golfSeasonOf(r.date) === year);
    if (!season) {
      return (
        <section className="space-y-4" data-sport-level="season">
          <DrillTrail steps={[{ label: 'Career', href: basePath }, { label: year }]} />
          <p style={{ color: 'var(--mech-text-soft)' }}>No rounds in {year}.</p>
        </section>
      );
    }
    return <SeasonLevel year={year} season={season} log={log} byRound={byRound} official={official} holesNote={holesNote} kind={isKind(view.stat) ? view.stat : null} href={href} basePath={basePath} />;
  }

  // ── Career: Overview and Details ────────────────────────────────────────────
  return <CareerLevel profileId={profileId} data={data} details={view.depth === 'details'} href={href} basePath={basePath} />;
}

// ─────────────────────────────────────────────────────────────────────────────
// Career
// ─────────────────────────────────────────────────────────────────────────────

function CareerLevel({ profileId, data, details, href, basePath }: { profileId: string; data: GolfProfileData; details: boolean; href: GolfHref; basePath: string }) {
  const { handicap, career, seasons, rounds } = data;
  const courses = data.courses ?? [];
  const best = (t: GolfTotals, season?: string) => {
    if (!t.best18) return '—';
    const b = t.best18;
    return b.roundId ? <Link href={href({ season: season ?? golfSeasonOf(b.date), game: roundKey(b.roundId) })} className={door} style={{ color: 'var(--mech-accent-light)' }} data-golf-best={b.roundId}>{b.gross}</Link> : b.gross;
  };
  const roundHref = (r: GolfRoundListed) => href({ season: golfSeasonOf(r.date), game: roundKey(r.id) });

  // The section a link asked for (`#trends`, `#courses`, `#rivals`) opens on arrival.
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setAsked(window.location.hash ? window.location.hash.slice(1) : null);
    read();
    // A link inside the app writes the address without a `hashchange`; read once more after it has.
    const again = window.setTimeout(read, 80);
    window.addEventListener('hashchange', read);
    return () => { window.clearTimeout(again); window.removeEventListener('hashchange', read); };
  }, [details]);

  // The year whose rounds sit under the seasons table (A6): the latest at first.
  const [yearShown, setYearShown] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const shownYear = yearShown && seasons.some(s => s.year === yearShown) ? yearShown : seasons[0]?.year ?? null;

  // The rivals' preview line on the Overview; the panel itself reads its own.
  const [rivals, setRivals] = useState<RivalsView | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/profile/${profileId}/rivals?sport=golf`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then((body: RivalsView | null) => { if (!cancelled && body) setRivals(body); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [profileId]);
  const shownRivals = rivals?.rivals ?? [];
  const topRival = shownRivals[0] ?? null;
  const hasRivals = !!rivals && (rivals.selfView || shownRivals.length > 0 || !!rivals.yours);

  const dial = (
    <HandicapDial index={handicap.index} label={handicap.provisional ? 'HCP EST · EARLY' : 'HCP EST'} size={148} />
  );
  const depthSwitch = (
    <nav aria-label="Depth" className="ea-mech-recess grid grid-cols-2 rounded-[13px] p-[3px]" data-golf-depth={details ? 'details' : 'overview'}>
      <Link href={basePath} scroll={false} aria-current={details ? undefined : 'page'} className="ea-mech-key inline-flex h-11 items-center justify-center rounded-[10px] text-[13px] font-semibold" data-golf-depth-key="overview">Overview</Link>
      <Link href={href({ depth: 'details' })} scroll={false} aria-current={details ? 'page' : undefined} className="ea-mech-key inline-flex h-11 items-center justify-center rounded-[10px] text-[13px] font-semibold" data-golf-depth-key="details">Details</Link>
    </nav>
  );
  const latestSeason = seasons[0] ?? null;
  const series = handicap.series;

  if (!details) {
    const latest = rounds.slice(0, 3);
    const dig: Array<{ id: string; label: string; line: string; to: string; extra?: ReactNode }> = [];
    if (latestSeason) dig.push({ id: 'years', label: 'Year by year', line: `${latestSeason.year} · ${latestSeason.avg18 === null ? 'no 18-hole average' : `avg ${one(latestSeason.avg18)}`} · ${latestSeason.rounds} ${latestSeason.rounds === 1 ? 'round' : 'rounds'}`, to: `${href({ depth: 'details' })}#years` });
    if (courses.length > 0) {
      const bests = courses.map(c => c.best18).filter((n): n is number => n !== null);
      dig.push({ id: 'courses', label: 'Courses played', line: `${courses.length} ${courses.length === 1 ? 'course' : 'courses'}${bests.length > 0 ? ` · best ${Math.min(...bests)}` : ''}`, to: `${href({ depth: 'details' })}#courses` });
    }
    dig.push({
      id: 'trends',
      label: 'Trends',
      line: series.length >= 2 ? `Handicap ${formatHandicapIndex(series[0].index)} to ${formatHandicapIndex(series[series.length - 1].index)}` : 'Handicap and scoring over time',
      to: `${href({ depth: 'details' })}#trends`,
      extra: series.length >= 2 ? <Spark values={series.map(p => -p.index)} label={`Handicap estimate, from ${formatHandicapIndex(series[0].index)} to ${formatHandicapIndex(series[series.length - 1].index)}`} /> : undefined,
    });
    if (latestSeason && latestSeason.holesScored > 0) dig.push({ id: 'scores', label: 'Scores', line: `${latestSeason.year} · ${latestSeason.kinds.eagle + latestSeason.kinds.birdie} under par · ${latestSeason.kinds.par} pars · ${latestSeason.kinds.bogey + latestSeason.kinds.double} over`, to: href({ season: latestSeason.year }) });
    if (hasRivals) dig.push({ id: 'rivals', label: 'Rivals', line: topRival ? `${topRival.person.name} · ${recordLine(topRival.record.versus)}` : 'Head-to-head records', to: `${href({ depth: 'details' })}#rivals` });
    return (
      <section className="space-y-4" data-sport-level="career" data-golf-depth-view="overview">
        <DrillTrail steps={[{ label: 'Career' }]} />
        {depthSwitch}
        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <div className="space-y-4">
            {/* 1. The dial and three readouts. */}
            <div className="ea-mech-panel rounded-[18px] p-4" data-golf-overview-panel="">
              <div className="flex justify-center">{dial}</div>
              <div className="mt-3 grid grid-cols-3 gap-2" data-sport-tiles="">
                <Readout label="Rounds" value={career.rounds} />
                <Readout label="Scoring avg" value={one(career.avg18)} />
                {career.best18?.roundId
                  ? <Readout label="Best 18" value={career.best18.gross} href={href({ season: golfSeasonOf(career.best18.date), game: roundKey(career.best18.roundId) })} />
                  : <Readout label="Best 18" value={career.best18 ? career.best18.gross : '—'} />}
              </div>
            </div>
            {/* 2. Latest rounds. */}
            {latest.length > 0 && (
              <div data-golf-latest="">
                <h2 className="ea-mech-micro mb-2 px-1">Latest rounds</h2>
                <ul className="space-y-2">
                  {latest.map(r => <li key={r.id}><RoundRow round={r} href={roundHref(r)} marks={r.hidden ? ['Hidden'] : []} showYear /></li>)}
                </ul>
              </div>
            )}
          </div>
          {/* 3. Dig deeper: each row previews a section and opens it. */}
          <div data-golf-dig="">
            <h2 className="ea-mech-micro mb-2 px-1">Dig deeper</h2>
            <ul className="ea-mech-panel overflow-hidden rounded-[18px]">
              {dig.map((d, i) => (
                <li key={d.id} style={i > 0 ? { borderTop: '1px solid var(--mech-hairline)' } : undefined}>
                  <Link href={d.to} scroll={false} className="ea-mech-btn flex min-h-[56px] items-center gap-3 px-4 py-2" data-golf-dig-row={d.id}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>{d.label}</span>
                      <span className="ea-mech-micro mt-0.5 block truncate !text-[9px]">{d.line}</span>
                    </span>
                    {d.extra}
                    <Chevron />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    );
  }

  const yearRounds = shownYear ? rounds.filter(r => golfSeasonOf(r.date) === shownYear) : [];
  return (
    <section className="space-y-4" data-sport-level="career" data-golf-depth-view="details">
      <DrillTrail steps={[{ label: 'Career' }]} />
      {depthSwitch}
      {/* 1. The full stat cluster. */}
      <div className="ea-mech-panel rounded-[18px] p-4 lg:flex lg:items-center lg:gap-5">
        <div className="flex justify-center lg:shrink-0">{dial}</div>
        <StatCluster totals={career} className="mt-3 lg:mt-0 lg:flex-1" />
      </div>

      {/* 2. Year by year. */}
      <ExpandableSection
        label="Year by year"
        name="years"
        defaultOpen
        summary={`${seasons.length} ${seasons.length === 1 ? 'season' : 'seasons'}`}
        action={<InfoToggle open={noteOpen} onToggle={() => setNoteOpen(o => !o)} label="How these are counted" controls="golf-counting-note" />}
      >
        <div id="years">
          {noteOpen && <p id="golf-counting-note" className="px-4 py-3 text-xs" style={{ color: 'var(--mech-text-soft)', borderBottom: '1px solid var(--mech-hairline)' }} data-golf-counting-note="">Average and best read 18-hole rounds. To par and putts are per 18 holes, so 9-hole rounds count too.</p>}
          <MechTable
            caption="Golf career, by year"
            head={['Season', 'Rds', 'Avg', 'To par', 'Best', 'Fir', 'Gir', 'Putts']}
            rows={seasons.map(s => ({ id: s.year, cells: [<Link key="y" href={href({ season: s.year })} className={door} style={{ color: 'var(--mech-accent-light)' }} data-season-link={s.year}>{s.year}</Link>, ...totalsCells(s, best(s, s.year))] }))}
            foot={['Career', ...totalsCells(career, best(career))]}
          />
          {/* A6: a year's rounds, in place. */}
          {shownYear && (
            <div className="space-y-3 p-3" style={{ borderTop: '1px solid var(--mech-hairline)' }} data-golf-year-rounds={shownYear}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="ea-mech-recess ea-mech-scroll flex max-w-full gap-[3px] overflow-x-auto rounded-[13px] p-[3px]" role="group" aria-label="Year">
                  {seasons.map(s => (
                    <button key={s.year} type="button" onClick={() => setYearShown(s.year)} aria-pressed={s.year === shownYear} className="ea-mech-key ea-mech-readout inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] px-3 text-[13px]" data-golf-year-key={s.year}>{s.year}</button>
                  ))}
                </div>
                <span className="ea-mech-micro" data-golf-year-count="">{yearRounds.length} {yearRounds.length === 1 ? 'round' : 'rounds'}</span>
                <Link href={href({ season: shownYear })} className={`${key} ml-auto`} style={{ color: 'var(--mech-text)' }} data-golf-open-season={shownYear}>Open season</Link>
              </div>
              {yearRounds.length === 0
                ? <p className="ea-mech-micro">No rounds to show here.</p>
                : <ul className="grid gap-2 lg:grid-cols-2">{yearRounds.map(r => <li key={r.id}><RoundRow round={r} href={roundHref(r)} marks={r.hidden ? ['Hidden'] : []} /></li>)}</ul>}
            </div>
          )}
        </div>
      </ExpandableSection>

      {/* 3. Courses played (A9). */}
      {courses.length > 0 && (
        <ExpandableSection key={`courses-${asked === 'courses'}`} label="Courses played" name="courses" defaultOpen={asked === 'courses'} summary={`${courses.length} ${courses.length === 1 ? 'course' : 'courses'}`}>
          <ul id="courses" data-golf-courses="">
            {courses.map((c, i) => (
              <li key={c.key} style={i > 0 ? { borderTop: '1px solid var(--mech-hairline)' } : undefined}>
                <Link href={href({ course: c.key })} className="ea-mech-btn flex min-h-[60px] items-center gap-3 px-4 py-2" data-golf-course-row={c.key}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>{c.course}</span>
                    <span className="ea-mech-micro mt-0.5 block truncate !text-[9px]">
                      {[`${c.rounds} ${c.rounds === 1 ? 'round' : 'rounds'}`, c.last ? `last ${day(c.last)} ${c.last.slice(0, 4)}` : null, c.toPar18 !== null ? `avg ${toParText(c.toPar18)}` : null, c.best18 !== null ? `best ${c.best18}` : c.best9 !== null ? `best ${c.best9} (9)` : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <Spark values={c.series.map(n => -n)} label={`Score to par by round at ${c.course}: ${c.series.map(n => toParText(n)).join(', ')}`} />
                  <Chevron />
                </Link>
              </li>
            ))}
          </ul>
        </ExpandableSection>
      )}

      {/* 4. Trends — recent form, the handicap and scoring charts. */}
      <ExpandableSection key={`trends-${asked === 'trends'}`} label="Trends" name="trends" defaultOpen={asked === 'trends'} lazy summary={handicap.index === null ? undefined : `Handicap ${formatHandicapIndex(handicap.index)}`}>
        <div id="trends" className="p-3" data-golf-trends="">
          <GolfBreakdown profileId={profileId} />
        </div>
      </ExpandableSection>

      {/* 5. Rivals — head-to-head in golf (Play, 244); the athlete chooses what shows. */}
      {hasRivals && (
        <ExpandableSection key={`rivals-${asked === 'rivals'}`} label="Rivals" name="rivals" defaultOpen={asked === 'rivals'} lazy summary={topRival ? `${topRival.person.name} · ${recordLine(topRival.record.versus)}` : undefined}>
          <div id="rivals" className="p-3 [&>section]:mb-0">
            <RivalsPanel profileId={profileId} sportKey="golf" />
          </div>
        </ExpandableSection>
      )}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Season
// ─────────────────────────────────────────────────────────────────────────────

function SeasonLevel({ year, season, log, byRound, official, holesNote, kind, href, basePath }: {
  year: string;
  season: GolfProfileData['seasons'][number];
  log: GolfRoundListed[];
  byRound: Record<string, GolfHoleRow[]> | null;
  official: string[];
  holesNote: ReactNode;
  kind: ScoreKind | null;
  href: GolfHref;
  basePath: string;
}) {
  // A course is a filter on the round log: one tap to see only its rounds, one to see all again.
  const [course, setCourse] = useState<string | null>(null);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const shown = course ? log.filter(r => same(r.course, course)) : log;
  const kindHoles = kind && byRound ? holesOfKind(log.map(r => ({ id: r.id, date: r.date, course: r.course, holeRows: byRound[r.id] ?? [] })), kind) : null;
  const scored = SCORE_KINDS.reduce((n, k) => n + season.kinds[k.id], 0);
  const best = season.best18;
  const bestHref = best?.roundId ? href({ season: year, game: roundKey(best.roundId) }) : null;

  const scores = season.holesScored > 0 && (
    <ExpandableSection label="Scores" name="scores" defaultOpen summary={`${season.holesScored} holes`}>
      <div className="space-y-3 p-3">
        {/* The five score types as one thin bar, in the score colours. */}
        {scored > 0 && (
          <div className="flex h-[6px] overflow-hidden rounded-full" style={{ backgroundColor: 'var(--mech-progress-empty)' }} role="img" aria-label={SCORE_KINDS.map(k => `${season.kinds[k.id]} ${k.label.toLowerCase()}`).join(', ')} data-golf-kind-bar="">
            {SCORE_KINDS.map(k => season.kinds[k.id] > 0 && <span key={k.id} className="block h-full" style={{ width: `${(season.kinds[k.id] / scored) * 100}%`, backgroundColor: toneVar(KIND_LOOK[k.id].tone), opacity: k.id === 'par' ? 0.55 : 1 }} />)}
          </div>
        )}
        <ul className="grid grid-cols-5 gap-1.5" data-golf-kinds="">
          {SCORE_KINDS.map(k => {
            const n = season.kinds[k.id];
            const look = KIND_LOOK[k.id];
            const body = (
              <>
                <span className="relative mx-auto flex h-9 w-9 items-center justify-center">
                  <ScoreMark kind={look.mark} size={34} colour={toneVar(look.tone)} />
                  <span className="ea-mech-readout relative text-[15px] leading-none" style={{ color: toneTextVar(look.tone) }}>{n}</span>
                </span>
                <span className="ea-mech-micro mt-1.5 block truncate text-center !text-[8px] !tracking-[0.02em]">{k.label.replace(' or better', '+').replace(' or worse', '+')}</span>
                <span className="sr-only">{k.label}</span>
              </>
            );
            return (
              <li key={k.id} className="min-w-0">
                {n > 0 ? (
                  <Link href={href({ season: year, stat: kind === k.id ? null : k.id })} scroll={false} aria-current={kind === k.id ? 'true' : undefined} className="ea-mech-panel ea-mech-btn block min-h-[64px] rounded-xl px-1 py-2" style={kind === k.id ? { boxShadow: 'inset 0 0 0 2px var(--mech-selected-border), var(--mech-panel-depth)' } : undefined} data-golf-kind-door={k.id}>{body}</Link>
                ) : (
                  <div className="ea-mech-recess min-h-[64px] rounded-xl px-1 py-2 opacity-60">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
        {/* A7: the selected type's holes, in place. */}
        {kind && (
          <div data-golf-kind-list={kind}>
            <div className="mb-1 flex items-center justify-between gap-3">
              <h4 className="ea-mech-micro">{SCORE_KINDS.find(k => k.id === kind)!.label} in {year}</h4>
              <Link href={href({ season: year })} scroll={false} className={door} style={{ color: 'var(--mech-accent-light)' }}>Close</Link>
            </div>
            {!kindHoles && holesNote}
            {kindHoles && kindHoles.length === 0 && <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>None in the rounds shown here.</p>}
            {kindHoles && kindHoles.length > 0 && (
              <ul className="ea-mech-recess overflow-hidden rounded-xl">
                {kindHoles.map((h, i) => (
                  <li key={`${h.roundId}:${h.n}`} style={i > 0 ? { borderTop: '1px solid var(--mech-hairline)' } : undefined}>
                    <Link href={href({ season: year, game: roundKey(h.roundId), hole: h.n })} className="ea-mech-btn flex min-h-[48px] items-center gap-3 px-3 text-sm" data-golf-kind-hole={`${h.roundId}:${h.n}`}>
                      <span className="ea-mech-readout shrink-0 text-[13px]">Hole {h.n} · Par {h.par}</span>
                      <span className="ea-mech-micro min-w-0 flex-1 truncate !text-[9px]">{h.course} · {day(h.date)}</span>
                      <span className="ea-mech-readout shrink-0 text-[15px]" style={{ color: toneTextVar(KIND_LOOK[kind].tone) }}>{h.strokes}</span>
                      <Chevron />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </ExpandableSection>
  );

  const byPar = season.byPar.length > 0 && (
    <ExpandableSection label="By par" name="by-par" summary={season.byPar.map(p => `P${p.par} ${toParText(Math.round(p.toPar * 10) / 10)}`).join(' · ')}>
      <div className="grid grid-cols-3 gap-2 p-3">
        {season.byPar.map(p => (
          <div key={p.par} data-golf-row={`par-${p.par}`}>
            <Readout label={`Par ${p.par}s · ${p.holes} played`} value={toParText(Math.round(p.toPar * 10) / 10)} tone={p.toPar <= 0 ? 'good' : undefined} />
          </div>
        ))}
      </div>
    </ExpandableSection>
  );

  const byCourse = season.courses.length > 0 && (
    <ExpandableSection label="By course" name="by-course" defaultOpen={!!course} summary={`${season.courses.length} ${season.courses.length === 1 ? 'course' : 'courses'}`}>
      <MechTable
        caption={`Rounds by course, ${year}`}
        head={['Course', 'Rds', 'To par', 'Best']}
        rows={season.courses.map(c => {
          const bestRound = c.best18 !== null ? log.find(r => same(r.course, c.course) && r.holes === 18 && r.gross === c.best18) : undefined;
          return {
            id: `course-${c.course}`,
            cells: [
              <button key="c" type="button" onClick={() => setCourse(cur => (cur && same(cur, c.course) ? null : c.course))} aria-pressed={!!course && same(course, c.course)} className={`${door} text-left`} style={{ color: 'var(--mech-accent-light)' }} data-golf-course={c.course}>{c.course}</button>,
              c.rounds,
              toParText(c.toPar18),
              bestRound ? <Link key="b" href={href({ season: year, game: roundKey(bestRound.id) })} className={door} style={{ color: 'var(--mech-accent-light)' }} data-golf-course-best={bestRound.id}>{c.best18}</Link> : c.best18 ?? (c.best9 !== null ? `${c.best9} (9)` : '—'),
            ],
          };
        })}
      />
    </ExpandableSection>
  );

  const rounds = (
    <ExpandableSection label="Rounds" name="rounds" defaultOpen summary={`${shown.length} ${shown.length === 1 ? 'round' : 'rounds'}`}>
      <div className="space-y-2 p-3">
        {/* A8: the course filter, as a chip that clears it. */}
        {course && (
          <button type="button" onClick={() => setCourse(null)} className="ea-mech-panel ea-mech-btn inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold" style={{ color: 'var(--mech-text)' }} aria-label={`Showing rounds at ${course}. Show all courses`} data-golf-course-clear="">
            <span className="truncate">{course}</span>
            <span aria-hidden="true" style={{ color: 'var(--mech-label)' }}>×</span>
          </button>
        )}
        {shown.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>No rounds to show here.</p>
        ) : (
          <ul className="space-y-2" data-golf-rounds="">
            {shown.map(r => (
              <li key={r.id}>
                <RoundRow round={r} href={href({ season: year, game: roundKey(r.id) })} marks={[...(official.includes(r.id) ? ['Official'] : []), ...(r.hidden ? ['Hidden'] : [])]} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </ExpandableSection>
  );

  return (
    <section className="space-y-4" data-sport-level="season" data-golf-season={year}>
      <DrillTrail steps={[{ label: 'Career', href: basePath, attrs: { 'data-golf-up': 'career' } }, { label: year }]} />
      {/* 1. Readouts, always shown. */}
      <StatCluster
        totals={season}
        className="sm:grid-cols-4 lg:grid-cols-7"
        tail={[bestHref
          ? <Readout key="best" label="Best 18" value={best!.gross} href={bestHref} />
          : <Readout key="best" label="Best 18" value={best ? best.gross : '—'} />]}
      />
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          {scores}
          {byPar}
          {byCourse}
        </div>
        {rounds}
      </div>
    </section>
  );
}
