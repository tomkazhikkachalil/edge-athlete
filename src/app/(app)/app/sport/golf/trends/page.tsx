'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import AppHeader from '@/components/AppHeader';
import TrendLineChart from '@/components/charts/TrendLineChart';
import ExpandableSection from '@/components/mech/ExpandableSection';
import InfoToggle from '@/components/mech/InfoToggle';
import Readout from '@/components/mech/Readout';
import { toParLabel } from '@/lib/golf/scoring';
import { formatHandicapIndex } from '@/lib/golf/handicap';

interface TrendPoint {
  round_id: string;
  date: string;
  course: string;
  holes: number;
  gross_score: number;
  par: number;
  to_par: number;
  putts_per_hole: number | null;
  fir_pct: number | null;
  gir_pct: number | null;
}

interface HandicapPoint {
  date: string;
  index: number;
}

interface TrendSummary {
  rounds: number;
  avgToParLast5: number | null;
  avgToParAll: number | null;
  bestToPar: number | null;
  avgPuttsPerHole: number | null;
  avgFirPct: number | null;
  avgGirPct: number | null;
  handicapIndex: number | null;
  handicapRounds: number;
  handicapProvisional?: boolean;
}

type HolesFilter = 'all' | '9' | '18';
type RangeFilter = 10 | 25 | 200;

const shortDate = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// The dialect's line colour: one token, both themes (the after-the-round spec, Dec 10 2026 — D12).
const LINE = 'var(--mech-accent-light)';
const switchKey = 'ea-mech-key inline-flex h-11 items-center justify-center rounded-[10px] px-1 text-[13px] font-semibold';

/** "avg 1.9 · latest 2" — a section's one-line summary; empty with no points. */
function summaryOf(points: Array<{ value: number }>, format: (v: number) => string, places = 1): string | undefined {
  if (points.length === 0) return undefined;
  const avg = points.reduce((n, p) => n + p.value, 0) / points.length;
  const to = (v: number) => Math.round(v * 10 ** places) / 10 ** places;
  return `Avg ${format(to(avg))} · Latest ${format(to(points[points.length - 1].value))}`;
}

export default function GolfTrendsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [series, setSeries] = useState<TrendPoint[]>([]);
  const [summary, setSummary] = useState<TrendSummary | null>(null);
  const [handicapSeries, setHandicapSeries] = useState<HandicapPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [holesFilter, setHolesFilter] = useState<HolesFilter>('all');
  const [range, setRange] = useState<RangeFilter>(25);
  const [infoOpen, setInfoOpen] = useState(false);
  const [noHandicapOpen, setNoHandicapOpen] = useState(false);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!authLoading && !user) router.push('/');
  }, [user, authLoading, router]);

  // Same as the rounds list: the loading/error reset is synchronisation keyed
  // on the fetch's own inputs, so it happens during render.
  const [syncedQuery, setSyncedQuery] = useState({ uid: user?.id, range, holesFilter });
  if (
    syncedQuery.uid !== user?.id ||
    syncedQuery.range !== range ||
    syncedQuery.holesFilter !== holesFilter
  ) {
    setSyncedQuery({ uid: user?.id, range, holesFilter });
    if (user?.id) {
      setLoading(true);
      setError(null);
    }
  }

  useEffect(() => {
    if (!user?.id) return;
    const seq = ++requestSeqRef.current;

    (async () => {
      try {
        const params = new URLSearchParams({ limit: String(range) });
        if (holesFilter !== 'all') params.set('holes', holesFilter);
        const response = await fetch(`/api/golf/trends?${params}`);
        if (seq !== requestSeqRef.current) return;
        if (!response.ok) {
          setError('Failed to load trends');
          return;
        }
        const data = await response.json();
        if (seq !== requestSeqRef.current) return;
        setSeries(data.series);
        setSummary(data.summary);
        setHandicapSeries(data.handicapSeries || []);
      } catch (e) {
        if (seq !== requestSeqRef.current) return;
        console.error('Failed to load trends:', e);
        setError('Failed to load trends');
      } finally {
        if (seq === requestSeqRef.current) setLoading(false);
      }
    })();
  }, [user?.id, holesFilter, range]);

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand"></div>
      </div>
    );
  }

  const toParPoints = series.map(p => ({
    label: shortDate(p.date),
    value: p.to_par,
    meta: `${p.course} (${p.holes})`,
  }));
  const puttsPoints = series
    .filter(p => p.putts_per_hole !== null)
    .map(p => ({ label: shortDate(p.date), value: p.putts_per_hole as number, meta: p.course }));
  const firPoints = series
    .filter(p => p.fir_pct !== null)
    .map(p => ({ label: shortDate(p.date), value: p.fir_pct as number, meta: p.course }));
  const girPoints = series
    .filter(p => p.gir_pct !== null)
    .map(p => ({ label: shortDate(p.date), value: p.gir_pct as number, meta: p.course }));
  const pct = (v: number) => `${v}%`;

  return (
    <div className="min-h-screen bg-canvas">
      <AppHeader showSearch={false} />

      <div className="ea-mech bg-transparent mx-auto max-w-[880px] space-y-4 px-4 py-6" data-golf-trends-page="">
        {/* Title, the count under it, the Rounds key. */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <h1 className="text-2xl font-bold" style={{ color: 'var(--mech-text)' }}>Golf Trends</h1>
              <InfoToggle open={infoOpen} onToggle={() => setInfoOpen(o => !o)} label="About how the trends are computed" controls="golf-trends-info" />
            </div>
            {summary && !loading && (
              <p className="ea-mech-micro" data-golf-trends-count="">
                Last {summary.rounds} round{summary.rounds !== 1 ? 's' : ''}
              </p>
            )}
          </div>
          <Link href="/app/sport/golf/rounds" className="ea-mech-panel ea-mech-btn inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-[13px] font-semibold" style={{ color: 'var(--mech-text)' }} aria-label="View rounds list">
            Rounds
          </Link>
        </div>
        {infoOpen && (
          <p id="golf-trends-info" className="ea-mech-recess rounded-xl p-3 text-xs leading-relaxed" style={{ color: 'var(--mech-text-soft)' }}>
            9- and 18-hole rounds are compared by to-par and per-hole stats. Use the filters to
            isolate one format. Rounds without putts/FIR/GIR data are omitted from those charts. The handicap follows the full World Handicap System method from your rated rounds: net double bogey hole caps where course data allows, the 9-hole expected-score conversion, exceptional-score reductions, and the Low-Index soft/hard caps. Below three rated rounds it&apos;s a conservative provisional figure. It excludes only the daily playing-conditions adjustment (PCC — association-only data), and is not an official index.
          </p>
        )}

        {/* The two switches: which rounds, how far back. */}
        <div className="grid gap-2 sm:grid-cols-2">
          <div role="group" aria-label="Round length" className="ea-mech-recess grid grid-cols-3 rounded-[13px] p-[3px]">
            {(['all', '18', '9'] as HolesFilter[]).map(f => (
              <button key={f} type="button" onClick={() => setHolesFilter(f)} aria-pressed={holesFilter === f} className={switchKey} data-golf-trends-holes={f}>
                {f === 'all' ? 'All rounds' : `${f}-hole`}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Range" className="ea-mech-recess grid grid-cols-3 rounded-[13px] p-[3px]">
            {([10, 25, 200] as RangeFilter[]).map(r => (
              <button key={r} type="button" onClick={() => setRange(r)} aria-pressed={range === r} className={switchKey} data-golf-trends-range={r}>
                {r === 200 ? 'All time' : `Last ${r}`}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-16 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-brand"></div>
            <p className="mt-3" style={{ color: 'var(--mech-text-soft)' }}>Crunching your rounds…</p>
          </div>
        ) : error ? (
          <div role="alert" className="ea-mech-recess rounded-xl px-4 py-3 text-sm" style={{ color: 'var(--mech-danger-text)' }}>{error}</div>
        ) : series.length < 2 ? (
          <div className="ea-mech-panel rounded-[18px] p-10 text-center">
            <h2 className="mb-2 text-lg font-semibold" style={{ color: 'var(--mech-text)' }}>Not enough rounds yet</h2>
            <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>
              Log at least two rounds{holesFilter !== 'all' ? ` (${holesFilter}-hole)` : ''} and your
              trends will appear here.
            </p>
          </div>
        ) : (
          <>
            {/* Five readouts. */}
            {summary && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-golf-trends-readouts="">
                <Readout
                  className="col-span-2 sm:col-span-1"
                  label={`Handicap est.${summary.handicapIndex !== null ? ` · ${summary.handicapRounds} rd${summary.handicapRounds === 1 ? '' : 's'}${summary.handicapProvisional ? ' · provisional' : ''}` : ''}`}
                  value={summary.handicapIndex !== null ? formatHandicapIndex(summary.handicapIndex) : '—'}
                  tone="good"
                />
                <Readout
                  label="Avg to par · last 5"
                  value={summary.avgToParLast5 !== null ? (summary.avgToParLast5 > 0 ? `+${summary.avgToParLast5}` : summary.avgToParLast5) : '—'}
                  tone={summary.avgToParLast5 !== null && summary.avgToParLast5 <= 0 ? 'good' : undefined}
                />
                <Readout
                  label="Best round"
                  value={summary.bestToPar !== null ? toParLabel(summary.bestToPar) : '—'}
                  tone={summary.bestToPar !== null && summary.bestToPar <= 0 ? 'good' : undefined}
                />
                <Readout label="Putts per hole" value={summary.avgPuttsPerHole ?? '—'} />
                <Readout label="Avg GIR" value={summary.avgGirPct !== null ? `${summary.avgGirPct}%` : '—'} tone="teal" meter={summary.avgGirPct} />
              </div>
            )}

            {/* The handicap chart, always shown. */}
            {handicapSeries.length >= 2 ? (
              <div className="ea-mech-panel rounded-[18px] p-4" data-golf-trends-handicap="">
                <TrendLineChart
                  bare
                  title="Handicap index (estimated)"
                  points={handicapSeries.map(p => ({ label: shortDate(p.date), value: p.index }))}
                  color={LINE}
                  rollingWindow={0}
                  formatValue={v => formatHandicapIndex(Math.round(v * 10) / 10)}
                />
              </div>
            ) : summary?.handicapIndex === null ? (
              <div className="ea-mech-panel rounded-[18px] px-4 py-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>No estimated handicap yet</p>
                  <InfoToggle open={noHandicapOpen} onToggle={() => setNoHandicapOpen(o => !o)} label="About the estimated handicap" controls="golf-trends-no-handicap" />
                </div>
                {noHandicapOpen && (
                  <p id="golf-trends-no-handicap" className="pb-3 text-xs leading-relaxed" style={{ color: 'var(--mech-text-soft)' }}>
                    Your estimated handicap starts from your very first round logged with a
                    course rating and slope (find them on the course&apos;s scorecard, or pick
                    the course from search — ratings fill in automatically). It&apos;s marked
                    provisional until three rated rounds are in; 18-hole rounds count
                    first, and 9-hole rounds join once an estimate exists.
                  </p>
                )}
              </div>
            ) : null}

            {/* Four sections, each one chart. */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
              <ExpandableSection label="Score to par" name="to-par" defaultOpen summary={summaryOf(toParPoints, v => toParLabel(v))}>
                <div className="p-4">
                  <TrendLineChart bare title="Score to par" points={toParPoints} color={LINE} formatValue={v => toParLabel(Math.round(v * 10) / 10)} />
                </div>
              </ExpandableSection>
              <ExpandableSection label="Putts per hole" name="putts" summary={summaryOf(puttsPoints, v => v.toFixed(2), 2)}>
                <div className="p-4">
                  <TrendLineChart bare title="Putts per hole" points={puttsPoints} color={LINE} />
                </div>
              </ExpandableSection>
              <ExpandableSection label="Fairways hit" name="fairways" summary={summaryOf(firPoints, pct)}>
                <div className="p-4">
                  <TrendLineChart bare title="Fairways in regulation" points={firPoints} color="var(--mech-media)" unit="%" yDomain={[0, 100]} />
                </div>
              </ExpandableSection>
              <ExpandableSection label="Greens in regulation" name="greens" summary={summaryOf(girPoints, pct)}>
                <div className="p-4">
                  <TrendLineChart bare title="Greens in regulation" points={girPoints} color="var(--mech-gir-text)" unit="%" yDomain={[0, 100]} />
                </div>
              </ExpandableSection>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
