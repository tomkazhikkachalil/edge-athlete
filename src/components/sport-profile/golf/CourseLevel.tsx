'use client';

/**
 * One course's history on the golf profile (after-the-round spec, Dec 10
 * 2026 — D13; A10, A11): `?course=<key>`. The totals, the by-year rows and
 * the hole averages come folded from the server over every round there (a
 * hidden round counts); the rounds listed are the ones this viewer may see,
 * already in the profile's list.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import TrendLineChart from '@/components/charts/TrendLineChart';
import DrillTrail from '@/components/mech/DrillTrail';
import ExpandableSection from '@/components/mech/ExpandableSection';
import Readout from '@/components/mech/Readout';
import { toneTextVar, toneVar } from '@/lib/golf/score-card';
import { averageTone, bestAndToughest, golfSeasonOf, pctText, toParText, type GolfCourseHistory, type GolfHoleRow } from '@/lib/sport-profile/golf-rules';
import type { GolfHref } from '../GolfProfile';
import type { GolfProfileData } from '../types';
import { day, dayYear, MechTable, one, pctOf, RoundRow } from './parts';

const roundKey = (id: string) => `round:${id}`;
type Load = { key: string; state: 'loading' | 'error' } | { key: string; state: 'ready'; history: GolfCourseHistory | null; holes: Record<string, GolfHoleRow[]>; official: string[] };

export default function GolfCourseLevel({ profileId, courseKey, data, href, basePath }: { profileId: string; courseKey: string; data: GolfProfileData; href: GolfHref; basePath: string }) {
  const [load, setLoad] = useState<Load>({ key: courseKey, state: 'loading' });
  if (load.key !== courseKey) setLoad({ key: courseKey, state: 'loading' });
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/profile/${profileId}/sport-profile?sport=golf&course=${encodeURIComponent(courseKey)}`, { credentials: 'include' })
      .then(async r => {
        if (!r.ok) throw new Error(String(r.status));
        return (await r.json()) as { history?: GolfCourseHistory | null; holes?: Record<string, GolfHoleRow[]>; official?: string[] };
      })
      .then(body => { if (!cancelled) setLoad({ key: courseKey, state: 'ready', history: body.history ?? null, holes: body.holes ?? {}, official: body.official ?? [] }); })
      .catch(() => { if (!cancelled) setLoad({ key: courseKey, state: 'error' }); });
    return () => { cancelled = true; };
  }, [profileId, courseKey]);

  const rounds = data.rounds.filter(r => r.courseKey === courseKey);
  const row = (data.courses ?? []).find(c => c.key === courseKey) ?? null;
  const ready = load.state === 'ready' && load.key === courseKey ? load : null;
  const failed = load.state === 'error' && load.key === courseKey;
  const name = ready?.history?.course || row?.course || rounds[0]?.course || 'Course';
  const trail = <DrillTrail steps={[{ label: 'Career', href: basePath, attrs: { 'data-golf-up': 'career' } }, { label: 'Courses', href: `${href({ depth: 'details' })}#courses`, attrs: { 'data-golf-up': 'courses' } }, { label: name }]} />;

  if (!ready && !failed) {
    return (
      <section className="space-y-4" data-sport-level="course" data-golf-course-page={courseKey}>
        {trail}
        <div className="min-h-[30vh]" aria-busy="true" data-golf-course-loading="" />
      </section>
    );
  }
  if (!ready) {
    return (
      <section className="space-y-4" data-sport-level="course" data-golf-course-page={courseKey}>
        {trail}
        <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }} role="alert">This course could not be loaded. Check your connection and try again.</p>
      </section>
    );
  }
  const history = ready.history;
  const holesOf = ready.holes;
  if (!history) {
    return (
      <section className="space-y-4" data-sport-level="course" data-golf-course-page={courseKey}>
        {trail}
        <p style={{ color: 'var(--mech-text-soft)' }} data-golf-course-missing="">No rounds at this course.</p>
      </section>
    );
  }

  const t = history.totals;
  const best = t.best18 ?? t.best9;
  const bestHref = best?.roundId ? href({ season: golfSeasonOf(best.date), game: roundKey(best.roundId) }) : null;
  const bestLabel = t.best18 ? 'Best' : t.best9 ? 'Best (9)' : 'Best';
  // Score to par at this course, one point per scored round this viewer may list, oldest first.
  const points = [...rounds].reverse().filter(r => r.toPar !== null).map(r => ({ label: `${day(r.date)} ${r.date.slice(2, 4)}`, value: r.toPar as number, meta: `${r.gross} (${r.holes})` }));
  const extremes = bestAndToughest(history.holeAvg);
  // A hole's cell opens that hole on the most recent listed round that scored it.
  const latestWith = (n: number) => rounds.find(r => (holesOf[r.id] ?? []).some(h => h.n === n && h.strokes !== null));

  return (
    <section className="space-y-4" data-sport-level="course" data-golf-course-page={courseKey}>
      {trail}

      {/* 1. The course and its eight readouts. */}
      <div className="ea-mech-panel rounded-[18px] p-4">
        <div className="flex items-start gap-3">
          <span className="ea-mech-recess ea-mech-readout inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[13px]" aria-hidden="true" style={{ color: 'var(--mech-accent-light)' }}>
            {history.course.split(/\s+/).slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('')}
          </span>
          <div className="min-w-0">
            <h2 className="break-words text-lg font-bold leading-tight" style={{ color: 'var(--mech-text)' }}>{history.course}</h2>
            <p className="ea-mech-micro mt-1">
              {[history.par ? `Par ${history.par}` : null, history.first ? `First played ${dayYear(history.first.date)}` : null, history.location].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" data-sport-tiles="">
          <Readout label="Rounds" value={t.rounds} />
          <Readout label="Scoring avg" value={one(t.avg18)} />
          <Readout label="To par / 18" value={toParText(t.toPar18)} tone={t.toPar18 !== null && t.toPar18 <= 0 ? 'good' : undefined} />
          {bestHref ? <Readout label={bestLabel} value={best!.gross} href={bestHref} /> : <Readout label={bestLabel} value={best ? best.gross : '—'} />}
          <Readout label="First round" value={toParText(history.first?.toPar ?? null)} />
          <Readout label="Fairways" value={pctText(t.fairways)} tone="blue" meter={pctOf(t.fairways)} />
          <Readout label="Greens" value={pctText(t.greens)} tone="teal" meter={pctOf(t.greens)} />
          <Readout label="Putts / 18" value={one(t.putts18)} />
        </div>
      </div>

      {/* 2. Score to par here, one point per round. */}
      {points.length >= 2 && (
        <div className="ea-mech-panel rounded-[18px] p-4" data-golf-course-chart="">
          <TrendLineChart bare title="Score to par at this course" points={points} color="var(--mech-accent-light)" rollingWindow={0} pointNoun="round" formatValue={v => toParText(Math.round(v * 10) / 10)} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        {/* 3. Rounds here. */}
        <div data-golf-course-rounds="">
          <h3 className="ea-mech-micro mb-2 px-1">Rounds here</h3>
          {rounds.length === 0
            ? <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>No rounds to show here.</p>
            : <ul className="space-y-2" data-golf-rounds="">{rounds.map(r => <li key={r.id}><RoundRow round={r} href={href({ season: golfSeasonOf(r.date), game: roundKey(r.id) })} marks={[...(ready.official.includes(r.id) ? ['Official'] : []), ...(r.hidden ? ['Hidden'] : [])]} showYear /></li>)}</ul>}
        </div>

        <div className="space-y-4">
          {/* 4. Hole averages (A11). */}
          {history.holeAvg.length > 0 && (
            <ExpandableSection label="Hole averages" name="hole-averages" defaultOpen summary={extremes ? `Best ${extremes.best.n} · Toughest ${extremes.toughest.n}` : undefined}>
              <div className="p-3">
                <ul className="grid grid-cols-6 gap-1.5 sm:grid-cols-9" data-golf-hole-averages="">
                  {history.holeAvg.map(a => {
                    const tone = averageTone(a.avg);
                    const at = latestWith(a.n);
                    const body = (
                      <>
                        <span aria-hidden="true" className="absolute inset-0 rounded-[10px] opacity-[0.12]" style={tone === 'text' ? undefined : { backgroundColor: toneVar(tone) }} />
                        <span className="ea-mech-micro relative block !text-[9px]">{a.n}</span>
                        <span className="ea-mech-readout relative mt-1 block text-[13px] leading-none" style={{ color: toneTextVar(tone) }}>{toParText(Math.round(a.avg * 10) / 10)}</span>
                        <span className="ea-mech-micro relative mt-1 block !text-[8px]">P{a.par}</span>
                      </>
                    );
                    const label = `Hole ${a.n}, par ${a.par}: average ${toParText(Math.round(a.avg * 10) / 10)} over ${a.played} ${a.played === 1 ? 'round' : 'rounds'}`;
                    return (
                      <li key={a.n} className="min-w-0" data-golf-hole-average={a.n}>
                        {at
                          ? <Link href={href({ season: golfSeasonOf(at.date), game: roundKey(at.id), hole: a.n })} aria-label={label} className="ea-mech-recess ea-mech-btn relative block min-h-[56px] rounded-[10px] px-0.5 py-1.5 text-center">{body}</Link>
                          : <div role="img" aria-label={label} className="ea-mech-recess relative min-h-[56px] rounded-[10px] px-0.5 py-1.5 text-center">{body}</div>}
                      </li>
                    );
                  })}
                </ul>
                {extremes && (
                  <p className="ea-mech-micro mt-3" data-golf-hole-extremes="">
                    Best: hole {extremes.best.n} ({toParText(Math.round(extremes.best.avg * 10) / 10)}) · Toughest: hole {extremes.toughest.n} ({toParText(Math.round(extremes.toughest.avg * 10) / 10)})
                  </p>
                )}
              </div>
            </ExpandableSection>
          )}

          {/* 5. By year. */}
          {history.byYear.length > 0 && (
            <ExpandableSection label="By year" name="by-year" summary={`${history.byYear.length} ${history.byYear.length === 1 ? 'season' : 'seasons'}`}>
              <MechTable
                caption={`${history.course}, by year`}
                head={['Season', 'Rds', 'Avg', 'To par', 'Best']}
                rows={history.byYear.map(y => ({
                  id: `year-${y.year}`,
                  cells: [
                    <Link key="y" href={href({ season: y.year })} className="ea-mech-btn inline-flex min-h-[44px] items-center rounded-lg underline underline-offset-4" style={{ color: 'var(--mech-accent-light)' }}>{y.year}</Link>,
                    y.rounds,
                    one(y.avg18),
                    toParText(y.toPar18),
                    y.best18 ?? (y.best9 !== null ? `${y.best9} (9)` : '—'),
                  ],
                }))}
              />
            </ExpandableSection>
          )}
        </div>
      </div>
    </section>
  );
}
