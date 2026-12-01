'use client';

import { useRef, useState } from 'react';
import type { FinalPreviewModel } from '@/lib/golf/final-preview';
import CoverCarousel, { type CoverItem } from './CoverCarousel';
import { FlagIcon, SkyIcon, WindIcon } from './icons';

/**
 * The round plate (Tom's final preview spec, Nov 30 2026 — C): one tinted
 * panel that replaces the old table of rows. The cover on top when the post
 * has media (it grows open from nothing with the first item and closes with
 * the last), then the details: the course named once with its badge and
 * "Edit", the divider (round type and format, par), four readouts (date,
 * tee, yards, rating / slope) and the conditions, or the putting rule for an
 * indoor round.
 *
 * The date is a real date input laid over its tile when it can be changed
 * (an already-played round in the composer): a tap opens the phone's own
 * picker, and the value shows in the accent colour to say it can be tapped.
 */
export interface PlateDate {
  /** YYYY-MM-DD. */
  value: string;
  /** The latest day allowed (today). */
  max: string;
  onChange: (next: string) => void;
}

function Rivet() {
  return <span aria-hidden="true" className="ea-mech-final-rivet h-[5px] w-[5px] shrink-0 rounded-full" />;
}

function Tile({ label, hook, children }: { label: string; hook: string; children: React.ReactNode }) {
  return (
    <div className="ea-mech-recess relative flex h-[50px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1" data-final-tile={hook}>
      <span className="ea-mech-micro !text-[8px] !leading-3 !tracking-[0.12em]">{label}</span>
      {children}
    </div>
  );
}

const VALUE = 'ea-mech-readout max-w-full truncate text-[12px] leading-4 max-[359px]:text-[11px]';

export default function RoundPlate({ model, cover, onEdit, date }: {
  model: FinalPreviewModel;
  cover: readonly CoverItem[];
  onEdit?: () => void;
  date?: PlateDate;
}) {
  const dateRef = useRef<HTMLInputElement>(null);
  const [logoFailed, setLogoFailed] = useState<string | null>(null);
  const logo = model.course.logoUrl && logoFailed !== model.course.logoUrl ? model.course.logoUrl : null;
  const hasCover = cover.length > 0;

  return (
    <section aria-label="Round" className="ea-mech-final-panel overflow-hidden rounded-[18px]" data-final-plate="" data-final-has-cover={hasCover ? '' : undefined}>
      <div className="ea-mech-final-fold" data-open={hasCover ? '' : undefined}>
        <div className="ea-mech-final-fold-in">
          {hasCover && <CoverCarousel items={cover} />}
        </div>
      </div>

      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="ea-mech-recess inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full" data-final-badge={logo ? 'logo' : 'initials'}>
            <span className="ea-mech-final-badge inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-full">
              {logo ? (
                // A plain <img>, like CoursePlate: a 404 upstream must be a clean onError.
                // eslint-disable-next-line @next/next/no-img-element -- Logo.dev image; the optimizer would turn a miss into an error from our own origin
                <img src={logo} alt="" width={36} height={36} loading="lazy" className="h-full w-full object-cover" onError={() => setLogoFailed(logo)} />
              ) : (
                <span className="ea-mech-readout text-[12px] leading-none !text-[color:var(--mech-accent-light)]">{model.course.initials}</span>
              )}
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-bold leading-5 text-[color:var(--mech-text)]" data-final-course="">{model.course.title}</span>
            {model.course.sub && <span className="block truncate text-xs leading-4 text-[color:var(--mech-text-soft)]" data-final-course-sub="">{model.course.sub}</span>}
          </span>
          {onEdit && (
            <button type="button" onClick={onEdit} aria-label="Edit round details" className="ea-mech-btn -mr-2 inline-flex min-h-[44px] shrink-0 items-center rounded-lg px-2 text-[13px] font-semibold text-[color:var(--mech-accent-light)]" data-final-edit="">
              Edit
            </button>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2" data-final-divider="">
          <Rivet />
          <span className="ea-mech-micro min-w-0 truncate" data-final-round-kind="">{model.divider}</span>
          <span aria-hidden="true" className="ea-mech-final-divider h-px min-w-3 flex-1" />
          {model.par && <span className="ea-mech-micro shrink-0" data-final-par="">{model.par}</span>}
          <Rivet />
        </div>

        <div className="grid grid-cols-4 gap-1.5" data-final-readouts="">
          <Tile label="Date" hook="date">
            <span className={VALUE} style={date ? { color: 'var(--mech-accent-light)' } : undefined} data-final-date="">{model.date}</span>
            {date && (
              <input
                ref={dateRef}
                type="date"
                value={date.value}
                max={date.max}
                aria-label="Date played"
                onChange={e => { if (e.target.value) date.onChange(e.target.value); }}
                // A computer opens its picker only from the field's own
                // calendar mark, which is invisible here: ask for it.
                onClick={() => { try { dateRef.current?.showPicker?.(); } catch { /* the field's own tap stands */ } }}
                className="ea-mech-final-date absolute inset-0 h-full w-full cursor-pointer rounded-xl text-base"
                data-final-date-input=""
              />
            )}
          </Tile>
          {model.tee && (
            <>
              <Tile label="Tee" hook="tee">
                <span className="flex max-w-full items-center gap-1">
                  {model.tee.colour && <span aria-hidden="true" className="ea-mech-final-teedot h-[9px] w-[9px] shrink-0 rounded-full" style={{ backgroundColor: model.tee.colour }} />}
                  <span className={VALUE}>{model.tee.name}</span>
                </span>
              </Tile>
              <Tile label="Yards" hook="yards"><span className={VALUE}>{model.tee.yards}</span></Tile>
              <Tile label="Rtg / Slp" hook="rating"><span className={VALUE}>{model.tee.rtgSlp}</span></Tile>
            </>
          )}
        </div>

        {model.conditions && (
          <div className="flex min-w-0 items-center justify-between gap-3 text-xs leading-4 text-[color:var(--mech-text-soft)]" data-final-conditions="">
            <span className="flex min-w-0 items-center gap-1.5">
              {model.conditions.skyWord && (
                <>
                  <span className="shrink-0 text-[color:var(--mech-media)]"><SkyIcon sky={model.conditions.sky} size={16} /></span>
                  <span className="truncate" data-final-sky="">{model.conditions.skyWord}</span>
                </>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-2.5">
              {model.conditions.temperature && <span className="ea-mech-readout" data-final-temperature="">{model.conditions.temperature}</span>}
              {model.conditions.wind && (
                <span className="flex items-center gap-1.5">
                  <span className="text-[color:var(--mech-upload)]"><WindIcon size={16} /></span>
                  <span className="ea-mech-readout" data-final-wind="">{model.conditions.wind}</span>
                </span>
              )}
            </span>
          </div>
        )}

        {model.putting && (
          <div className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-[color:var(--mech-text-soft)]" data-final-putting="">
            <span className="shrink-0 text-[color:var(--mech-upload)]"><FlagIcon size={16} /></span>
            <span className="truncate font-semibold text-[color:var(--mech-text)]">{model.putting}</span>
          </div>
        )}
      </div>
    </section>
  );
}
