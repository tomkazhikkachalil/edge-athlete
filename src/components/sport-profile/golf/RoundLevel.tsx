'use client';

/**
 * The golf profile's Round and Hole pages (after-the-round spec, Dec 10 2026
 * — D10, D11; A13, H5). The round is `GolfRoundBody` (shared with the owner's
 * round page) under the drill trail, plus its photos and clips. The hole: the
 * live scoring card's own instruments, read only. Same addresses, same doors,
 * same people.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { HoleKeys, PuttsFixed, StatLamp } from '@/components/golf/scoring/ScoreControls';
import StrokesDial from '@/components/golf/scoring/StrokesDial';
import DrillTrail from '@/components/mech/DrillTrail';
import ExpandableSection from '@/components/mech/ExpandableSection';
import { puttTone, toneTextVar } from '@/lib/golf/score-card';
import { mediaCountByHole, mediaOfHole, scoreKindOf, type GolfHoleRow, type GolfMedia, type GolfRoundListed } from '@/lib/sport-profile/golf-rules';
import GolfMediaGrid from '../GolfMediaGrid';
import type { GolfHref } from '../GolfProfile';
import { day, key } from './parts';
import GolfRoundBody, { KIND_WORD } from './RoundBody';

const roundKey = (id: string) => `round:${id}`;

interface Props {
  round: GolfRoundListed | null;
  roundId: string;
  year: string | null;
  hole: number | null;
  /** The round's holes; null while the season's holes are being read. */
  card: GolfHoleRow[] | null;
  media: GolfMedia[];
  official: string[];
  holesNote: ReactNode;
  canEdit: boolean;
  href: GolfHref;
  basePath: string;
}

export default function GolfRoundLevel({ round, year, hole, card, media, official, holesNote, canEdit, href, basePath }: Props) {
  const router = useRouter();
  const seasonHref = year ? href({ season: year }) : basePath;
  const trailHead = [{ label: 'Career', href: basePath }, ...(year ? [{ label: year, href: seasonHref, attrs: { 'data-golf-up': 'season' } }] : [])];

  if (!round) {
    return (
      <section className="space-y-4" data-sport-level="game">
        <DrillTrail steps={[...trailHead, { label: 'Round' }]} />
        <p style={{ color: 'var(--mech-text-soft)' }} data-golf-round-missing="">This round is not available.</p>
      </section>
    );
  }
  const roundHref = href({ season: year, game: roundKey(round.id) });
  const holeHref = (n: number) => href({ season: year, game: roundKey(round.id), hole: n });

  // ── Hole ──────────────────────────────────────────────────────────────────
  if (hole) {
    const h = card?.find(x => x.n === hole) ?? null;
    const kind = h ? scoreKindOf(h.par, h.strokes) : null;
    const numbers = card?.map(x => x.n) ?? [];
    const at = numbers.indexOf(hole);
    const scores = new Map<number, { strokes: number; par: number }>();
    for (const x of card ?? []) if (x.strokes !== null && x.par !== null && x.strokes > 0 && x.par > 0) scores.set(x.n, { strokes: x.strokes, par: x.par });
    const rows = numbers.length > 0 ? [numbers.filter(n => n <= 9), numbers.filter(n => n >= 10)].filter(r => r.length > 0) : [];
    const holeMedia = mediaOfHole(media, round.id, hole);
    const scored = h && h.strokes !== null && h.par !== null && h.strokes > 0 && h.par > 0;
    return (
      <section className="mx-auto max-w-[560px] space-y-4 lg:max-w-none" data-sport-level="hole" data-golf-hole={hole}>
        <DrillTrail steps={[...trailHead, { label: day(round.date), href: roundHref, attrs: { 'data-golf-up': 'round' } }, { label: `Hole ${hole}` }]} />
        <div className="ea-mech-panel rounded-[18px] p-4">
          <div className="flex items-end gap-3">
            <h2 className="ea-mech-readout text-[40px] leading-none" style={{ color: 'var(--mech-text)' }}><span className="sr-only">Hole </span>{hole}</h2>
            <div className="min-w-0 pb-0.5">
              <p className="ea-mech-micro">
                {[h?.par ? `Par ${h.par}${h.parEst ? ' (est.)' : ''}` : null, h?.yards ? `${h.yards} yds` : null].filter(Boolean).join(' · ') || 'Hole'}
              </p>
              <p className="ea-mech-micro mt-1 truncate !text-[9px]">{round.course} · {day(round.date)}</p>
            </div>
          </div>
          {!card && <div className="mt-4">{holesNote}</div>}
          {card && !h && <p className="mt-4" style={{ color: 'var(--mech-text-soft)' }} data-golf-hole-missing="">This hole was not recorded in this round.</p>}
          {h && (
            <div className="mt-4" data-sport-tiles="">
              {scored ? (
                <div className="flex items-stretch justify-center gap-4">
                  <div className="w-[190px] max-w-[55%] [&_[data-strokes-minus]]:hidden [&_[data-strokes-plus]]:hidden">
                    {/* The live card's strokes dial, read only: its two step keys have nothing to do here. */}
                    <StrokesDial strokes={h.strokes!} par={h.par!} onChange={() => {}} onConfirm={() => {}} disabled />
                  </div>
                  <div className="flex flex-col items-center justify-center gap-3">
                    {h.putts !== null && (
                      <div className="flex" style={{ ['--mech-text' as string]: toneTextVar(puttTone(h.putts)) }} data-golf-putts={h.putts}>
                        <PuttsFixed putts={h.putts} rule="" name={`Putts: ${h.putts}`} />
                      </div>
                    )}
                    <div className="flex gap-3">
                      {(h.par ?? 0) >= 4 && h.fairway !== null && <StatLamp label="FIR" caption="Fairway" on={h.fairway} onToggle={() => {}} disabled />}
                      {h.green !== null && <StatLamp label="GIR" caption="Green" on={h.green} onToggle={() => {}} disabled />}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="ea-mech-micro">No score on this hole.</p>
              )}
              {/* The same facts as words: what the page said before, for a reader and for a test. */}
              <p className="ea-mech-micro mt-3 text-center" data-golf-hole-line="">
                {[
                  h.strokes === null ? null : `${h.strokes}${kind ? ` · ${KIND_WORD[kind]}` : ''}`,
                  h.putts === null ? null : `${h.putts} ${h.putts === 1 ? 'putt' : 'putts'}`,
                  h.penalties > 0 ? `${h.penalties} ${h.penalties === 1 ? 'penalty' : 'penalties'}` : null,
                ].filter(Boolean).join(' · ')}
              </p>
            </div>
          )}
        </div>
        {holeMedia.length > 0 && (
          <div data-golf-hole-media="">
            <h3 className="ea-mech-micro mb-2 px-1">Photos and clips</h3>
            <GolfMediaGrid media={holeMedia} describe={() => `Hole ${hole}, ${round.course}, ${day(round.date, true)}`} />
          </div>
        )}
        {/* Every hole of the round, in the score language; the current one outlined. */}
        {rows.length > 0 && (
          // Two rows of nine on a phone; on a large screen the two rows sit side by side: every hole in one row.
          <div className="ea-mech-panel rounded-[18px] p-3 lg:[&_[data-hole-keys]]:!flex-row lg:[&_[data-hole-keys]>div]:flex-1">
            <HoleKeys rows={rows} current={hole} scores={scores} onJump={n => router.push(holeHref(n), { scroll: false })} />
          </div>
        )}
        <nav aria-label="Holes" className="flex justify-between gap-3">
          {at > 0 ? <Link href={holeHref(numbers[at - 1])} scroll={false} className={key} style={{ color: 'var(--mech-text)' }} data-golf-hole-prev=""><span aria-hidden="true">←</span> Hole {numbers[at - 1]}</Link> : <span />}
          {at >= 0 && at < numbers.length - 1 ? <Link href={holeHref(numbers[at + 1])} scroll={false} className={key} style={{ color: 'var(--mech-text)' }} data-golf-hole-next="">Hole {numbers[at + 1]} <span aria-hidden="true">→</span></Link> : <span />}
        </nav>
      </section>
    );
  }

  // ── Round ─────────────────────────────────────────────────────────────────
  const roundMedia = media.filter(m => m.roundId === round.id);
  const isOfficial = official.includes(round.id);
  const courseHref = href({ course: round.courseKey });
  return (
    <section className="mx-auto max-w-[1000px] space-y-4" data-sport-level="game" data-golf-round={round.id}>
      <div className="flex items-center gap-2">
        <DrillTrail className="min-w-0 flex-1" steps={[...trailHead, { label: day(round.date) }]} />
        {canEdit && (
          <Link href={`/app/sport/golf/rounds/${round.id}`} aria-label="Edit this round" className={`${key} shrink-0`} style={{ color: 'var(--mech-text)' }} data-golf-edit="">Edit</Link>
        )}
      </div>
      <GolfRoundBody
        round={round}
        card={card}
        holesNote={holesNote}
        holeHref={holeHref}
        courseHref={courseHref}
        historyWord={canEdit ? 'Your history at this course' : 'History at this course'}
        mediaCount={mediaCountByHole(media, round.id)}
        marks={(isOfficial || round.hidden) ? (
          <>
            {isOfficial && <span className="ea-mech-micro ea-mech-recess inline-flex h-6 items-center rounded-xl px-2" style={{ color: 'var(--mech-accent-light)' }} data-golf-official="">Official event round</span>}
            {round.hidden && <span className="ea-mech-micro ea-mech-recess inline-flex h-6 items-center rounded-xl px-2" data-golf-hidden="">Hidden from your profile</span>}
          </>
        ) : undefined}
      >
        {/* 4. Photos and clips. */}
        {roundMedia.length > 0 && (
          <ExpandableSection label="Photos and clips" name="media" summary={String(roundMedia.length)}>
            <div className="p-3" data-golf-round-media="">
              <GolfMediaGrid
                media={roundMedia}
                describe={m => `${m.n ? `Hole ${m.n}, ` : ''}${round.course}, ${day(round.date, true)}`}
                caption={m => (m.n ? { text: `Hole ${m.n}`, href: holeHref(m.n) } : null)}
              />
            </div>
          </ExpandableSection>
        )}
      </GolfRoundBody>
    </section>
  );
}
