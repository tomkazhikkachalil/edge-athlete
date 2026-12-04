// Family console, Phase 6c: review hints (docs/specs/family-console.md).
// PURE, zero imports. Text only: the caption (or a held comment) is matched
// against what the family already told us and against a few shapes. No AI,
// no image reading, nothing leaves the device. A hint never blocks.

export type HintKind = 'full_name' | 'last_name' | 'school' | 'address' | 'phone' | 'email';

export interface Hint {
  kind: HintKind;
  /** "Spotted: [label]". */
  label: string;
  start: number;
  end: number;
}

export interface HintFacts {
  firstName?: string | null;
  lastName?: string | null;
  school?: string | null;
}

export const HINT_LABEL: Record<HintKind, string> = {
  full_name: 'full name',
  last_name: 'last name',
  school: 'school name',
  address: 'street address',
  phone: 'phone number',
  email: 'email address',
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ');
const words = (s: string) => esc(s).replace(/ /g, '\\s+');

const STREET = 'street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|crescent|cres|boulevard|blvd|way|place|pl|terrace|trail|circle';
const ADDRESS = new RegExp(`\\b\\d{1,5}\\s+(?:[A-Za-z'.-]+\\s+){0,3}(?:${STREET})\\b\\.?`, 'gi');
const PHONE = /(?:\+?\d{1,2}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

function all(text: string, re: RegExp, kind: HintKind, out: Hint[]) {
  for (const m of text.matchAll(re)) {
    if (m.index === undefined || m[0].length === 0) continue;
    out.push({ kind, label: HINT_LABEL[kind], start: m.index, end: m.index + m[0].length });
  }
}

/**
 * What a guardian may want to look at before approving, in reading order,
 * never overlapping (the longer, earlier match wins: a full name is not
 * also a last name).
 */
export function captionHints(text: string | null | undefined, facts: HintFacts): Hint[] {
  if (!text) return [];
  const found: Hint[] = [];
  const first = clean(facts.firstName);
  const last = clean(facts.lastName);
  const school = clean(facts.school);
  // A one or two letter name matches too much to be a hint.
  if (first.length >= 2 && last.length >= 3) all(text, new RegExp(`(?<![\\p{L}\\p{N}])${words(first)}\\s+${words(last)}(?![\\p{L}\\p{N}])`, 'giu'), 'full_name', found);
  if (last.length >= 3) all(text, new RegExp(`(?<![\\p{L}\\p{N}])${words(last)}(?![\\p{L}\\p{N}])`, 'giu'), 'last_name', found);
  if (school.length >= 4) all(text, new RegExp(`(?<![\\p{L}\\p{N}])${words(school)}(?![\\p{L}\\p{N}])`, 'giu'), 'school', found);
  all(text, ADDRESS, 'address', found);
  all(text, EMAIL, 'email', found);
  all(text, PHONE, 'phone', found);
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Hint[] = [];
  for (const h of found) {
    const prev = out[out.length - 1];
    if (prev && h.start < prev.end) continue;
    out.push(h);
  }
  return out;
}

/** The chips: one per kind, in the order first seen. */
export function hintKinds(hints: readonly Hint[]): HintKind[] {
  return [...new Set(hints.map(h => h.kind))];
}

/** The caption cut into plain and marked runs, for "Show". */
export function hintRuns(text: string, hints: readonly Hint[], kind: HintKind | null): Array<{ text: string; marked: boolean }> {
  const runs: Array<{ text: string; marked: boolean }> = [];
  let at = 0;
  for (const h of hints) {
    if (kind && h.kind !== kind) continue;
    if (h.start > at) runs.push({ text: text.slice(at, h.start), marked: false });
    runs.push({ text: text.slice(h.start, h.end), marked: true });
    at = h.end;
  }
  if (at < text.length) runs.push({ text: text.slice(at), marked: false });
  return runs;
}
