'use client';

import { Settings } from 'lucide-react';
import LazyImage from '@/components/LazyImage';
import { getInitials } from '@/lib/formatters';

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/**
 * The Training tab's profile card (Training tab redesign, Task A, Dec 14 2026):
 * who this is, the body's numbers this viewer may see, the week streak as a
 * large number and the week's seven days, Monday first. A tile is filled when
 * that day holds a workout or an activity.
 *
 * The card shows only what it is handed: a value the server withheld (height
 * and weight behind the body switch, the age) is simply absent, and `week` is
 * null when the workouts are private — then no streak and no tiles are drawn,
 * never a zero. The gear is the athlete's own (Training settings).
 */
export default function TrainingProfileCard({
  name,
  avatarUrl,
  height,
  weight,
  age,
  week,
  onSettings,
}: {
  name: string;
  avatarUrl: string | null;
  height: string | null;
  weight: string | null;
  age: number | null;
  /** The streak in weeks (null = nothing recorded yet: a dash, not a zero) and the week's days; null = not shared. */
  week: { streak: number | null; days: readonly boolean[] } | null;
  onSettings?: () => void;
}) {
  const facts = [height, weight, age !== null ? String(age) : null].filter((v): v is string => !!v);
  const done = week ? DAY_NAMES.filter((_, i) => week.days[i]) : [];
  return (
    <section
      className="rounded-2xl p-4"
      style={{ backgroundColor: 'var(--gym-primary)', color: '#ffffff', boxShadow: '0 3px 0 var(--gym-primary-edge)' }}
      data-training-profile-card=""
    >
      <div className="flex items-center gap-3">
        {avatarUrl ? (
          <LazyImage src={avatarUrl} alt={`${name} avatar`} className="h-14 w-14 shrink-0 rounded-full object-cover" width={56} height={56} />
        ) : (
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white text-lg font-bold" style={{ color: 'var(--gym-primary-edge)' }} aria-hidden="true">
            {getInitials(name)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold leading-tight" data-training-card-name="">
            {name}
          </p>
          {facts.length > 0 && (
            <p className="mt-0.5 truncate text-sm font-medium" data-training-card-facts="">
              {facts.join(' · ')}
              {age !== null && <span className="sr-only"> years old</span>}
            </p>
          )}
        </div>
        {onSettings && (
          <button
            type="button"
            onClick={onSettings}
            aria-label="Training settings"
            title="Training settings"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
            style={{ boxShadow: 'inset 0 0 0 1.5px rgb(255 255 255 / 0.7)' }}
            data-training-settings=""
          >
            <Settings className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {week && (
        <div className="mt-4 flex items-end gap-3">
          <div className="shrink-0" data-training-streak={week.streak ?? ''}>
            <p className="ea-mech-readout text-[30px] leading-none" style={{ color: '#ffffff' }}>
              {week.streak === null ? '–' : week.streak}
            </p>
            <p className="mt-1 text-xs font-medium">week streak</p>
          </div>
          <div
            className="ml-auto grid min-w-0 max-w-[21rem] flex-1 grid-cols-7 gap-1"
            role="img"
            aria-label={done.length > 0 ? `This week: ${done.join(', ')} done` : 'This week: nothing recorded yet'}
            data-training-days={week.days.map(d => (d ? '1' : '0')).join('')}
          >
            {DAY_LETTERS.map((letter, i) => (
              <span
                key={i}
                aria-hidden="true"
                className="flex h-[34px] items-center justify-center rounded-lg text-xs font-bold"
                style={week.days[i] ? { backgroundColor: '#ffffff', color: 'var(--gym-primary-edge)' } : { boxShadow: 'inset 0 0 0 1.5px rgb(255 255 255 / 0.7)' }}
              >
                {letter}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
