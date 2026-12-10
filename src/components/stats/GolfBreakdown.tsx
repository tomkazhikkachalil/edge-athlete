'use client';

/**
 * Golf's full professional breakdown, embedded in the Stats hub — the same
 * numbers and charts as /app/sport/golf/trends (same endpoint, same
 * formatting), viewable by ANYONE the profile is visible to. Until this
 * existed the trends experience was owner-only; the endpoint has carried a
 * visibility gate since the maps era and gained anonymous-public support in
 * the Stats Hub round.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import TrendLineChart from '../charts/TrendLineChart';
import Readout from '@/components/mech/Readout';
import { toParLabel } from '@/lib/golf/scoring';
import { formatHandicapIndex } from '@/lib/golf/handicap';

interface TrendPoint {
  round_id: string;
  date: string;
  course: string;
  holes: number;
  to_par: number;
  putts_per_hole: number | null;
  gir_pct: number | null;
}

interface TrendsSummary {
  rounds: number;
  avgToParLast5: number | null;
  bestToPar: number | null;
  avgPuttsPerHole: number | null;
  avgGirPct: number | null;
  handicapIndex: number | null;
  handicapRounds: number;
  handicapProvisional?: boolean;
}

interface TrendsResponse {
  series: TrendPoint[];
  summary: TrendsSummary;
  handicapSeries: Array<{ date: string; index: number }>;
  isOwner: boolean;
}

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default function GolfBreakdown({ profileId }: { profileId: string }) {
  const [data, setData] = useState<TrendsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    fetch(`/api/golf/trends?profileId=${profileId}`)
      .then(res => (res.ok ? res.json() : null))
      .then(body => {
        if (seq !== requestSeqRef.current) return;
        setData(body);
        setLoading(false);
      })
      .catch(() => {
        if (seq !== requestSeqRef.current) return;
        setLoading(false);
      });
  }, [profileId]);

  if (loading) {
    return (
      <div className="flex justify-center items-center py-8">
        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-brand"></div>
      </div>
    );
  }
  if (!data || data.series.length === 0) {
    return <p className="text-sm text-muted py-2">No rounds logged yet.</p>;
  }

  const { summary, handicapSeries, series, isOwner } = data;
  const toParPoints = series.map(p => ({
    label: shortDate(p.date),
    value: p.to_par,
    meta: `${p.course} (${p.holes})`,
  }));

  return (
    <div>
      {/* Summary tiles. The handicap is NOT repeated here (Nov 16 2026): golf's Career shows it as its first tile, right above. */}
      {/* Dec 10 2026 (the after-the-round spec): readouts in the dialect; a to-par number is green at even or under, never red. */}
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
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

      {/* Handicap trend, then scoring trend — the two charts that tell the
          story; the full four-chart spread stays on the trends page. */}
      <div className="grid gap-4 lg:grid-cols-2">
        {handicapSeries.length >= 2 && (
          <div className="ea-mech-recess rounded-2xl p-3">
            <TrendLineChart
              bare
              title="Handicap index (estimated)"
              points={handicapSeries.map(p => ({ label: shortDate(p.date), value: p.index }))}
              color="var(--mech-accent-light)"
              rollingWindow={0}
              formatValue={v => formatHandicapIndex(Math.round(v * 10) / 10)}
            />
          </div>
        )}
        {toParPoints.length >= 2 && (
          <div className="ea-mech-recess rounded-2xl p-3">
            <TrendLineChart bare title="Score to par" points={toParPoints} color="var(--mech-accent-light)" pointNoun="round" />
          </div>
        )}
      </div>

      {isOwner && (
        <Link
          href="/app/sport/golf/trends"
          className="ea-mech-panel ea-mech-btn mt-4 inline-flex h-11 items-center rounded-xl px-4 text-[13px] font-semibold"
          style={{ color: 'var(--mech-text)' }}
        >
          Open full trends
        </Link>
      )}
    </div>
  );
}
