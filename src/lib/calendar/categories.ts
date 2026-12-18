// Event category colors — STATIC Tailwind class strings only (never
// interpolated; SPORT_TAILWIND_COLORS precedent in config/sports-config.ts).

export interface CategoryColor {
  bg: string;      // solid fill: the round icon badge in the detail and preview headers
  soft: string;    // event chip/block fill on the calendar: a tint, with `text` as its ink (Dec 17 2026)
  edge: string;    // the chip/block's left edge, the one full-strength mark on it
  text: string;    // text on white
  border: string;
  dot: string;     // month-view mobile dot
}

export const CATEGORY_COLORS: Record<string, CategoryColor> = {
  general:    { bg: 'bg-violet-600', soft: 'bg-violet-100 dark:bg-violet-950', edge: 'border-l-violet-600 dark:border-l-violet-500', text: 'text-violet-700 dark:text-violet-300',  border: 'border-violet-600 dark:border-violet-500',  dot: 'bg-violet-600' },
  practice:   { bg: 'bg-sky-600', soft: 'bg-sky-100 dark:bg-sky-950', edge: 'border-l-sky-600 dark:border-l-sky-500', text: 'text-sky-700 dark:text-sky-300',     border: 'border-sky-600 dark:border-sky-500',     dot: 'bg-sky-600' },
  game:       { bg: 'bg-emerald-600', soft: 'bg-emerald-100 dark:bg-emerald-950', edge: 'border-l-emerald-600 dark:border-l-emerald-500', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-600 dark:border-emerald-500', dot: 'bg-emerald-600' },
  tournament: { bg: 'bg-amber-600', soft: 'bg-amber-100 dark:bg-amber-950', edge: 'border-l-amber-600 dark:border-l-amber-500', text: 'text-amber-700 dark:text-amber-300',   border: 'border-amber-600 dark:border-amber-500',   dot: 'bg-amber-600' },
  training:   { bg: 'bg-rose-600', soft: 'bg-rose-100 dark:bg-rose-950', edge: 'border-l-rose-600 dark:border-l-rose-500', text: 'text-rose-700 dark:text-rose-300',    border: 'border-rose-600 dark:border-rose-500',    dot: 'bg-rose-600' },
  social:     { bg: 'bg-teal-600', soft: 'bg-teal-100 dark:bg-teal-950', edge: 'border-l-teal-600 dark:border-l-teal-500', text: 'text-teal-700 dark:text-teal-300',    border: 'border-teal-600 dark:border-teal-500',    dot: 'bg-teal-600' },
  other:      { bg: 'bg-gray-500', soft: 'bg-gray-100 dark:bg-stone-800', edge: 'border-l-gray-500', text: 'text-gray-700 dark:text-stone-300',    border: 'border-gray-500',    dot: 'bg-gray-500' },
  workout:    { bg: 'bg-orange-600', soft: 'bg-orange-100 dark:bg-orange-950', edge: 'border-l-orange-600 dark:border-l-orange-500', text: 'text-orange-700 dark:text-orange-300',  border: 'border-orange-600 dark:border-orange-500',  dot: 'bg-orange-600' },
};

export const DEFAULT_CATEGORY_COLOR: CategoryColor = CATEGORY_COLORS.general;

export function categoryColor(category: string | null | undefined): CategoryColor {
  return CATEGORY_COLORS[category ?? ''] ?? DEFAULT_CATEGORY_COLOR;
}

export const CATEGORY_LABELS: Record<string, string> = {
  general: 'General',
  practice: 'Practice',
  game: 'Game',
  tournament: 'Tournament',
  training: 'Training',
  social: 'Social',
  other: 'Other',
  workout: 'Workout',
};
