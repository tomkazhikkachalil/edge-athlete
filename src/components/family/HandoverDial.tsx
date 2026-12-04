'use client';

import { daysLeftLabel, handoverDial } from '@/lib/family/handover-dial';
import { Eyebrow, Lamp } from './ui';

/**
 * Family console, screen 4 ("Hand over the keys"): the cooling-off dial,
 * the two fact tiles and the step list. Presentation only — the transfer
 * page (app/transfer/[profileId]) owns every action and all the logic.
 */
export default function HandoverDial({
  endsAt,
  now,
  athleteName,
  viewerIsAthlete,
  guardianKeepsView,
  emailConfirmed,
}: {
  endsAt: string;
  now: Date;
  athleteName: string;
  viewerIsAthlete: boolean;
  guardianKeepsView: boolean;
  emailConfirmed: boolean;
}) {
  const dial = handoverDial(endsAt, now);
  const size = 168;
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gap = 10;
  const seg = c / dial.segments - gap;
  const takeover = new Date(endsAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const steps: Array<{ label: string; state: 'done' | 'now' | 'next' }> = [
    { label: 'Started', state: 'done' },
    { label: viewerIsAthlete ? 'You added an email' : `${athleteName} added an email`, state: 'done' },
    { label: 'You both confirmed', state: 'done' },
    { label: `${dial.segments} day cooling off`, state: 'now' },
    { label: 'Keys handed over', state: 'next' },
  ];

  return (
    <div className="mb-6" data-family-handover-dial="">
      <div className="ea-surface flex flex-col items-center gap-3 rounded-2xl p-5">
        <div className="relative" style={{ width: size, height: size }} role="img" aria-label={daysLeftLabel(dial.daysLeft)}>
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
            {Array.from({ length: dial.segments }, (_, i) => (
              <circle
                key={i}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={`${seg} ${c - seg}`}
                strokeDashoffset={-(i * (seg + gap) + gap / 2)}
                className={i < dial.remaining ? 'stroke-brand' : 'stroke-surface-sunken'}
              />
            ))}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-5xl font-bold leading-none text-primary">{dial.daysLeft}</span>
            <Eyebrow className="mt-1">{dial.daysLeft === 1 ? 'Day left' : 'Days left'}</Eyebrow>
          </div>
        </div>
        <div className="text-center">
          <p className="text-base font-bold text-primary">Cooling off</p>
          <p className="text-sm text-muted">
            {viewerIsAthlete ? 'You take' : `${athleteName} takes`} over on {takeover}
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2">
          <div className="rounded-xl border border-border px-3 py-2">
            <Eyebrow>After</Eyebrow>
            <p className="text-sm font-semibold text-primary">
              {viewerIsAthlete
                ? guardianKeepsView ? 'Guardian can view' : 'Guardian removed'
                : guardianKeepsView ? 'You keep view only' : 'Your access ends'}
            </p>
          </div>
          <div className="rounded-xl border border-border px-3 py-2">
            <Eyebrow>Email</Eyebrow>
            <p className="text-sm font-semibold text-primary">{emailConfirmed ? 'Confirmed' : 'Added'}</p>
          </div>
        </div>
      </div>
      <ol className="mt-4 flex flex-col gap-2.5 px-1">
        {steps.map(s => (
          <li key={s.label} className={`flex items-center gap-3 text-sm ${s.state === 'now' ? 'font-semibold text-primary' : s.state === 'done' ? 'text-secondary' : 'text-muted'}`}>
            <Lamp tone={s.state === 'done' ? 'ok' : s.state === 'now' ? 'brand' : 'off'} />
            {s.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
