'use client';

/**
 * One golf round, drawn once (after-the-round spec, Dec 10 2026 — D10, A13,
 * H4): the hero panel, the scorecard (hole, par and score at first; one
 * control adds yards, plus or minus, putts, fairways and greens) and the
 * Course section. The golf profile's Round page and the owner's round page
 * (`/app/sport/golf/rounds/[id]`) both draw this; each adds its own top row
 * and its own extra sections. Inside `.ea-mech`.
 */
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Camera } from 'lucide-react';
import RoundTrace from '@/components/golf/RoundTrace';
import ScoreMark from '@/components/golf/scoring/ScoreMark';
import ExpandableSection from '@/components/mech/ExpandableSection';
import Readout from '@/components/mech/Readout';
import { readUnitPreference } from '@/lib/activities/format';
import { formatQuantity, fromInput, unitSystemOf } from '@/lib/activities/units';
import { weatherWord, windRange } from '@/lib/golf/round-steps';
import { puttTone, scoreMark, scoreName, toneTextVar, toneVar, totalTone } from '@/lib/golf/score-card';
import { frontBack, pctText, scoreKindOf, toParText, traceOfCode, type GolfHoleRow, type GolfRoundFacts, type ScoreKind } from '@/lib/sport-profile/golf-rules';
import { day, key, one, ToPar } from './parts';

export const KIND_WORD: Record<ScoreKind, string> = { eagle: 'Eagle or better', birdie: 'Birdie', par: 'Par', bogey: 'Bogey', double: 'Double or worse' };

export interface RoundBodyRound {
  date: string;
  course: string;
  location: string | null;
  tee: string | null;
  holes: number;
  type: string | null;
  par: number | null;
  gross: number | null;
  toPar: number | null;
  /** The round trace's code (`traceCode`); null or empty draws none. */
  trace: string | null;
  facts?: GolfRoundFacts | null;
}

interface Props {
  round: RoundBodyRound;
  /** The round's holes; null while they are being read. */
  card: GolfHoleRow[] | null;
  /** Shown while `card` is null. */
  holesNote?: ReactNode;
  /** Where a hole number opens; null draws the number as a plain plate. */
  holeHref: ((n: number) => string) | null;
  /** The course's history page; null draws the name as text and no history key. */
  courseHref: string | null;
  /** Small plates under the course name (Official, Hidden, Partial round…). */
  marks?: ReactNode;
  /** Photos and clips per hole, for the camera mark on the card. */
  mediaCount?: Map<number, number>;
  /** The history key's words: "Your history at this course" for the owner. */
  historyWord?: string;
  /** A word added to the conditions line ("Forecast at tee-off"). */
  conditionsNote?: string | null;
  /** Drawn at the end of the Course section's body. */
  courseExtra?: ReactNode;
  /** Sections after Course (photos and clips, notes). */
  children?: ReactNode;
}

/** A fairway or a green on the card: a lit green lamp when hit, an empty ring when missed, a dash when it was not recorded. Never a red cross. */
function Lamp({ state, word }: { state: boolean | null; word: string }) {
  if (state === null) return <span aria-label={`${word}: not recorded`} style={{ color: 'var(--mech-label)' }}>–</span>;
  return (
    <span
      role="img"
      aria-label={`${word}: ${state ? 'hit' : 'missed'}`}
      className="inline-block h-[11px] w-[11px] rounded-full align-middle"
      style={state ? { backgroundColor: 'var(--mech-good)', boxShadow: '0 0 6px var(--mech-good-glow)' } : { boxShadow: 'inset 0 0 0 1.5px var(--mech-lamp-ring)' }}
      data-golf-lamp={state ? 'on' : 'off'}
    />
  );
}

export default function GolfRoundBody({ round, card, holesNote, holeHref, courseHref, historyWord = 'History at this course', marks, mediaCount, conditionsNote, courseExtra, children }: Props) {
  const [full, setFull] = useState(false);
  const nines = card ? frontBack(card) : null;
  const played = (card ?? []).filter(h => h.strokes !== null);
  const fir = { hit: played.filter(h => h.fairway === true && (h.par ?? 0) >= 4).length, of: played.filter(h => h.fairway !== null && (h.par ?? 0) >= 4).length };
  const gir = { hit: played.filter(h => h.green === true).length, of: played.filter(h => h.green !== null).length };
  const putted = played.filter(h => h.putts !== null);
  const putts = putted.length > 0 ? putted.reduce((n, h) => n + h.putts!, 0) : null;
  const yards = (card ?? []).reduce((n, h) => n + (h.yards ?? 0), 0);
  const hasYards = (card ?? []).some(h => h.yards);
  const trace = traceOfCode(round.trace ?? '');
  const facts = round.facts ?? null;
  const unitSys = typeof window === 'undefined' ? 'metric' : unitSystemOf(readUnitPreference());
  const conditions = [
    facts?.weather ? weatherWord(facts.weather) ?? facts.weather : null,
    facts && facts.temperature !== null ? formatQuantity('temp', fromInput('temp', facts.temperature, 'imperial'), unitSys) : null,
    facts?.wind ? windRange(facts.wind) ?? facts.wind : null,
    conditionsNote || null,
  ].filter(Boolean).join(' · ');
  const courseSummary = [round.tee ? `${round.tee} tees` : null, hasYards ? `${yards.toLocaleString('en-US')} yds` : null, conditions || null].filter(Boolean).join(' · ');
  const plate = 'ea-mech-panel ea-mech-readout inline-flex h-10 w-10 items-center justify-center rounded-[10px] text-[13px]';

  const nineTable = (title: string, list: GolfHoleRow[], total: { strokes: number; par: number; putts: number | null } | null, totalWord: string) => (
    <div className="ea-mech-recess min-w-0 overflow-hidden rounded-2xl">
      <table className="w-full table-fixed border-collapse text-sm">
        <caption className="sr-only">{`${title}, ${round.course}, ${day(round.date, true)}`}</caption>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--mech-hairline)' }}>
            <th scope="col" className="ea-mech-micro w-[58px] px-2 py-2 text-left !text-[9px]">Hole</th>
            {full && hasYards && <th scope="col" className="ea-mech-micro px-0 py-2 text-right !text-[9px]" data-round-detail-yds-head="">Yds</th>}
            <th scope="col" className="ea-mech-micro px-0 py-2 text-center !text-[9px]">Par</th>
            <th scope="col" className="ea-mech-micro px-0 py-2 text-center !text-[9px]">Score</th>
            {full && <th scope="col" className="ea-mech-micro px-0 py-2 text-center !text-[9px]">+/−</th>}
            {full && <th scope="col" className="ea-mech-micro px-0 py-2 text-center !text-[9px]">Putts</th>}
            {full && <th scope="col" className="ea-mech-micro px-0 py-2 text-center !text-[9px]">Fir</th>}
            {full && <th scope="col" className="ea-mech-micro px-0 py-2 text-center !text-[9px]">Gir</th>}
          </tr>
        </thead>
        <tbody>
          {list.map(h => {
            const kind = scoreKindOf(h.par, h.strokes);
            const ok = h.strokes !== null && h.par !== null && h.strokes > 0 && h.par > 0;
            const tone = ok ? scoreName(h.strokes!, h.par!).tone : 'text';
            const count = mediaCount?.get(h.n);
            return (
              <tr key={h.n} style={{ borderBottom: '1px solid var(--mech-hairline)' }} data-golf-row={`hole-${h.n}`}>
                <th scope="row" className="px-1 py-0.5 text-left">
                  <span className="inline-flex items-center gap-1">
                    {holeHref
                      ? <Link href={holeHref(h.n)} scroll={false} aria-label={`Hole ${h.n}`} className={`${plate} ea-mech-btn`} style={{ color: 'var(--mech-text)' }} data-golf-hole-link={h.n}>{h.n}</Link>
                      : <span className={plate} style={{ color: 'var(--mech-text)' }}>{h.n}</span>}
                    {count ? (
                      <span className="ea-mech-micro inline-flex items-center gap-0.5 !text-[9px]" data-golf-hole-media-count={count}>
                        <Camera className="h-3 w-3" aria-hidden="true" />
                        {count}
                        <span className="sr-only"> photos and clips</span>
                      </span>
                    ) : null}
                  </span>
                </th>
                {full && hasYards && <td className="ea-mech-readout px-0 text-right text-[12px] !font-medium" style={{ color: 'var(--mech-text-soft)' }} data-round-detail-yds={h.n}>{h.yards ?? '–'}</td>}
                <td className="ea-mech-readout px-0 text-center text-[13px] !font-medium whitespace-nowrap" data-round-detail-par-estimated={h.par != null && h.parEst ? h.n : undefined}>
                  {h.par == null ? '—' : h.parEst ? <span data-golf-par-estimated={h.n}>{h.par}{' (est.)'}</span> : h.par}
                </td>
                <td className="px-0 text-center">
                  {ok ? (
                    <span className="relative mx-auto flex h-[30px] w-[30px] items-center justify-center rounded-[7px]" title={kind ? KIND_WORD[kind] : undefined}>
                      {tone !== 'text' && <span aria-hidden="true" className="absolute inset-0 rounded-[7px] opacity-[0.12]" style={{ backgroundColor: toneVar(tone) }} />}
                      <ScoreMark kind={scoreMark(h.strokes!, h.par!)} size={20} colour={toneVar(tone)} />
                      <span className="ea-mech-readout relative text-[14px] leading-none" style={{ color: toneTextVar(tone) }} data-golf-kind={kind ?? undefined}>{h.strokes}</span>
                    </span>
                  ) : '—'}
                </td>
                {full && <td className="ea-mech-readout px-0 text-center text-[12px] !font-medium" style={{ color: ok ? toneTextVar(tone) : undefined }}>{ok ? toParText(h.strokes! - h.par!) : '—'}</td>}
                {full && <td className="ea-mech-readout px-0 text-center text-[13px]" style={{ color: h.putts === null ? undefined : toneTextVar(puttTone(h.putts)) }}>{h.putts ?? '—'}</td>}
                {full && <td className="px-0 text-center">{(h.par ?? 4) < 4 ? <span aria-label="Fairway: does not apply" style={{ color: 'var(--mech-label)' }}>–</span> : <Lamp state={h.fairway} word="Fairway" />}</td>}
                {full && <td className="px-0 text-center"><Lamp state={h.green} word="Green" /></td>}
              </tr>
            );
          })}
        </tbody>
        {total && (
          <tfoot>
            <tr data-golf-row={totalWord.toLowerCase()}>
              <th scope="row" className="ea-mech-micro px-2 py-2.5 text-left">{totalWord}</th>
              {full && hasYards && <td className="ea-mech-readout px-0 text-right text-[12px]">{list.reduce((n, h) => n + (h.yards ?? 0), 0) || '—'}</td>}
              <td className="ea-mech-readout px-0 text-center text-[13px]">{total.par}</td>
              <td className="ea-mech-readout px-0 text-center text-[14px]">{total.strokes}</td>
              {full && <td className="ea-mech-readout px-0 text-center text-[12px]" style={{ color: toneVar(totalTone(total.strokes - total.par)) }}>{toParText(total.strokes - total.par)}</td>}
              {full && <td className="ea-mech-readout px-0 text-center text-[13px]">{total.putts ?? '—'}</td>}
              {full && <td />}
              {full && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
  const front = (card ?? []).filter(h => h.n <= 9);
  const back = (card ?? []).filter(h => h.n >= 10);

  return (
    <>
      {/* 1. The hero panel. */}
      <div className="ea-mech-panel rounded-[18px] p-4" data-golf-round-hero="">
        <div className="flex items-start gap-3">
          <span className="ea-mech-recess ea-mech-readout inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[13px]" aria-hidden="true" style={{ color: 'var(--mech-accent-light)' }}>
            {round.course.trim().split(/\s+/).slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('')}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-lg font-bold leading-tight" style={{ color: 'var(--mech-text)' }}>
              {courseHref ? <Link href={courseHref} className="ea-mech-btn rounded-lg" style={{ color: 'var(--mech-text)' }} data-golf-round-course="">{round.course}</Link> : round.course}
            </h2>
            <p className="ea-mech-micro mt-1">
              {day(round.date, true)} · {round.holes} holes{round.tee ? ` · ${round.tee} tees` : ''}
            </p>
            {marks && <div className="mt-1.5 flex flex-wrap gap-1.5">{marks}</div>}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3" data-sport-tiles="">
          <div className="flex items-baseline gap-2.5">
            <span className="ea-mech-readout text-[44px] leading-none" style={{ color: 'var(--mech-text)' }} data-golf-round-score="">{round.gross ?? '—'}</span>
            {round.gross === null ? <span className="ea-mech-micro">No score</span> : round.toPar !== null && <ToPar value={round.toPar} size={22} />}
          </div>
          {nines?.front && (
            <div data-golf-nine="front">
              <span className="ea-mech-readout text-[18px] leading-none">{nines.front.strokes}</span> <ToPar value={nines.front.strokes - nines.front.par} size={13} />
              <span className="ea-mech-micro mt-1 block !text-[9px]">Front nine</span>
            </div>
          )}
          {nines?.back && (
            <div data-golf-nine="back">
              <span className="ea-mech-readout text-[18px] leading-none">{nines.back.strokes}</span> <ToPar value={nines.back.strokes - nines.back.par} size={13} />
              <span className="ea-mech-micro mt-1 block !text-[9px]">Back nine</span>
            </div>
          )}
        </div>
        {trace.length > 0 && <RoundTrace holes={trace} className="mt-4" />}
        {card && card.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Readout label="Fairways" value={pctText(fir)} tone="blue" meter={fir.of > 0 ? Math.round((fir.hit / fir.of) * 100) : null} />
            <Readout label="Gir" value={pctText(gir)} tone="teal" meter={gir.of > 0 ? Math.round((gir.hit / gir.of) * 100) : null} />
            <Readout label="Putts" value={putts ?? '—'} />
            <Readout label="Putts / hole" value={putts === null ? '—' : one(Math.round((putts / putted.length) * 10) / 10)} />
          </div>
        )}
      </div>

      {!card && holesNote}
      {card && card.length === 0 && <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }} data-golf-no-holes="">This round was saved as a total: no hole-by-hole scores.</p>}

      {/* 2. The scorecard: score only at first; one control shows the full card (A13). */}
      {card && card.length > 0 && (
        <div className="ea-mech-panel rounded-[18px]" data-golf-scorecard={full ? 'full' : 'score'}>
          <div className="flex min-h-12 items-center justify-between gap-3 px-4">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>Scorecard</h3>
            <button type="button" onClick={() => setFull(f => !f)} aria-pressed={full} className="ea-mech-btn inline-flex min-h-[44px] items-center rounded-lg text-[13px] font-semibold" style={{ color: 'var(--mech-accent-light)' }} data-golf-card-detail="">
              {full ? 'Score only' : 'Putts, fairways, greens'}
            </button>
          </div>
          <div className={`grid gap-3 p-3 ${front.length > 0 && back.length > 0 ? 'lg:grid-cols-2' : ''}`} style={{ borderTop: '1px solid var(--mech-hairline)' }}>
            {front.length > 0 && nineTable('Front nine', front, nines?.front ?? null, 'Out')}
            {back.length > 0 && nineTable('Back nine', back, nines?.back ?? null, 'In')}
          </div>
        </div>
      )}

      {/* 3. The course. */}
      <ExpandableSection label="Course" name="course" summary={courseSummary || undefined}>
        <div className="space-y-3 p-3">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {([
              ['Format', `${round.holes} holes${round.type === 'indoor' ? ' · Indoor' : ''}`],
              ['Par', round.par ?? '—'],
              ['Tee', round.tee ?? '—'],
              ['Yards', hasYards ? yards.toLocaleString('en-US') : '—'],
              ['Rating', facts?.rating ?? '—'],
              ['Slope', facts?.slope ?? '—'],
            ] as const).map(([label, value]) => (
              <div key={label} className="ea-mech-recess min-w-0 rounded-xl px-3 py-2.5">
                <dd className="ea-mech-readout truncate text-[14px] leading-none">{value}</dd>
                <dt className="ea-mech-micro mt-1.5 !text-[9px]">{label}</dt>
              </div>
            ))}
          </dl>
          {conditions && <p className="ea-mech-micro" data-golf-conditions="">{conditions}</p>}
          {round.location && <p className="ea-mech-micro">{round.location}</p>}
          {courseHref && <Link href={courseHref} className={key} style={{ color: 'var(--mech-text)' }} data-golf-course-history="">{historyWord}</Link>}
          {courseExtra}
        </div>
      </ExpandableSection>

      {children}
    </>
  );
}
