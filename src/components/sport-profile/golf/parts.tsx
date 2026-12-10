'use client';

/**
 * The golf profile's shared rows and slots (after-the-round spec, Dec 10
 * 2026 — D8 to D13). Inside `.ea-mech`. Every hook the pages' tests hang on
 * (`data-golf-round-link`, `data-golf-row`, …) is set by the caller or kept here.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import RoundTrace from '@/components/golf/RoundTrace';
import Readout from '@/components/mech/Readout';
import { toneVar, totalTone } from '@/lib/golf/score-card';
import { pctText, toParText, traceOfCode, type GolfRoundListed, type GolfTotals } from '@/lib/sport-profile/golf-rules';

export const day = (date: string, long = false) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const dayYear = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const one = (n: number | null) => (n === null ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(1));
export const pctOf = (r: { hit: number; of: number }) => (r.of > 0 ? Math.round((r.hit / r.of) * 100) : null);

/** A purple text door inside a table or a line. */
export const door = 'ea-mech-btn inline-flex min-h-[44px] items-center rounded-lg underline underline-offset-4';
/** A raised key. */
export const key = 'ea-mech-panel ea-mech-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-[13px] font-semibold';

export function Chevron() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="shrink-0" style={{ color: 'var(--mech-chevron)' }}>
      <path d="M4.5 2.5L8 6l-3.5 3.5" />
    </svg>
  );
}

/** A round total against par, in the score language: green at even or under, plain over. Never red. */
export function ToPar({ value, size = 20 }: { value: number | null; size?: number }) {
  return (
    <span className="ea-mech-readout leading-none" style={{ fontSize: size, color: value === null ? 'var(--mech-label)' : toneVar(totalTone(value)) }} data-golf-to-par="">
      {toParText(value)}
    </span>
  );
}

/**
 * One round in a list: course, date, the round trace, to par (large), strokes
 * (small, grey), a chevron. The whole row opens the round. `marks` are the
 * words the old row carried ("Official", "Hidden").
 */
export function RoundRow({ round, href, marks = [], showYear = false }: { round: GolfRoundListed; href: string; marks?: string[]; showYear?: boolean }) {
  const trace = traceOfCode(round.trace);
  return (
    <Link href={href} className="ea-mech-recess ea-mech-btn flex min-h-[64px] items-center gap-3 rounded-2xl px-3.5 py-2.5" data-golf-round-link={round.id}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>{round.course}</span>
        <span className="ea-mech-micro mt-0.5 block truncate !text-[9px]">
          {[showYear ? dayYear(round.date) : day(round.date), `${round.holes} holes`, ...marks].join(' · ')}
        </span>
        {trace.length > 0 && <RoundTrace holes={trace} className="mt-1.5 max-w-[220px]" />}
      </span>
      <span className="shrink-0 text-right">
        <span className="block"><ToPar value={round.toPar} /></span>
        <span className="ea-mech-readout mt-1 block text-[12px] !font-medium leading-none" style={{ color: 'var(--mech-label)' }} data-golf-round-gross="">{round.gross ?? '—'}</span>
      </span>
      <Chevron />
    </Link>
  );
}

/** The stat cluster of a set of rounds, as readouts. `extra` slots lead (a dial's readouts, Best 18). */
export function StatCluster({ totals, lead = [], tail = [], className = '' }: { totals: GolfTotals; lead?: ReactNode[]; tail?: ReactNode[]; className?: string }) {
  const fir = pctOf(totals.fairways);
  const gir = pctOf(totals.greens);
  return (
    <div className={`grid grid-cols-3 gap-2 ${className}`} data-sport-tiles="">
      {lead}
      <Readout label="Rounds" value={totals.rounds} />
      <Readout label="Scoring avg" value={one(totals.avg18)} />
      <Readout label="To par / 18" value={toParText(totals.toPar18)} tone={totals.toPar18 !== null && totals.toPar18 <= 0 ? 'good' : undefined} />
      {tail}
      <Readout label="Fairways" value={pctText(totals.fairways)} tone="blue" meter={fir} />
      <Readout label="Greens" value={pctText(totals.greens)} tone="teal" meter={gir} />
      <Readout label="Putts / 18" value={one(totals.putts18)} />
    </div>
  );
}

/** A small line of numbers (score to par by round, a handicap's path): a picture with a text alternative. */
export function Spark({ values, label, width = 72, height = 22 }: { values: readonly number[]; label: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = (width - 4) / (values.length - 1);
  const points = values.map((v, i) => `${(2 + i * step).toFixed(1)},${(2 + (height - 4) * (1 - (v - min) / span)).toFixed(1)}`);
  const [lx, ly] = points[points.length - 1].split(',');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={label} className="shrink-0" data-golf-spark="">
      <polyline points={points.join(' ')} fill="none" stroke="var(--mech-accent-light)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="2" fill="var(--mech-accent-light)" />
    </svg>
  );
}

/** A table in the dialect: mono numbers, label-style heads; it scrolls sideways on a phone with its first column pinned. */
export function MechTable({ caption, head, rows, foot }: { caption: string; head: string[]; rows: Array<{ id: string; cells: ReactNode[] }>; foot?: ReactNode[] }) {
  return (
    <div className="ea-mech-scroll overflow-x-auto">
      <table className="w-full min-w-max border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--mech-hairline)' }}>
            {head.map((h, i) => <th key={h} scope="col" className={`ea-mech-micro whitespace-nowrap px-3 py-2 !text-[9px] ${i === 0 ? 'sticky left-0 text-left' : 'text-right'}`} style={i === 0 ? { backgroundColor: 'var(--mech-panel)' } : undefined}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id} style={{ borderBottom: '1px solid var(--mech-hairline)' }} data-golf-row={r.id}>
              {r.cells.map((c, i) => i === 0
                ? <th key={i} scope="row" className="sticky left-0 whitespace-nowrap px-3 py-0.5 text-left text-sm font-semibold" style={{ backgroundColor: 'var(--mech-panel)', color: 'var(--mech-text)' }}>{c}</th>
                : <td key={i} className="ea-mech-readout whitespace-nowrap px-3 py-0.5 text-right text-[13px] !font-medium">{c}</td>)}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr data-golf-row="total">
              {foot.map((c, i) => i === 0
                ? <th key={i} scope="row" className="sticky left-0 whitespace-nowrap px-3 py-2.5 text-left text-sm font-bold" style={{ backgroundColor: 'var(--mech-panel)', color: 'var(--mech-text)' }}>{c}</th>
                : <td key={i} className="ea-mech-readout whitespace-nowrap px-3 py-2.5 text-right text-[13px]">{c}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
