// Family console, Phase 6c: the family record export (docs/specs/
// family-console.md). Pure: rows in, one CSV out. Guardians only (the route).

import { csvEscape } from '../contacts/rules';

export interface RecordLine {
  /** ISO time. */
  at: string;
  /** Consent | Approvals | Controls | Managers | Safety | Schedule | Emergency info | Other. */
  area: string;
  who: string;
  what: string;
}

export const RECORD_COLUMNS = ['When (UTC)', 'Area', 'Who', 'What'] as const;
/** The most rows one export carries; past it the file says so. */
export const RECORD_MAX = 5000;

const AREA_OF: Array<[RegExp, string]> = [
  [/^emergency_viewed$/, 'Emergency info'],
  [/^(post|comment|fan|ask|chat|invite)_/, 'Approvals'],
  [/^controls_changed$/, 'Controls'],
  [/^(manager_|abilities_changed$|decide_switch$|agreement_|record_exported$)/, 'Managers'],
  [/^(locked|unlocked|quiet_changed|club_verified_changed|coach_noted|public_listing_changed)$/, 'Safety'],
  [/^(ride_|live_changed$|emergency_changed$)/, 'Schedule'],
  [/^share_card_/, 'Recruiting'],
];

export function recordArea(kind: string): string {
  for (const [re, area] of AREA_OF) if (re.test(kind)) return area;
  return 'Other';
}

export function recordCsv(lines: readonly RecordLine[], truncated: boolean): string {
  const sorted = [...lines].sort((a, b) => b.at.localeCompare(a.at));
  const out = [RECORD_COLUMNS.join(',')];
  for (const l of sorted) out.push([csvEscape(l.at), csvEscape(l.area), csvEscape(l.who), csvEscape(l.what)].join(','));
  if (truncated) out.push(csvEscape(`# The record is longer than ${RECORD_MAX} rows; this file holds the newest.`));
  return out.join('\r\n') + '\r\n';
}

export function recordFileName(firstName: string, today: string): string {
  const safe = firstName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'athlete';
  return `family-record-${safe}-${today}.csv`;
}
