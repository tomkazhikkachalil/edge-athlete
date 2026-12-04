// Family console (docs/specs/family-console.md): what "needs you" counts.
// Pure — the badge, the menu card and the home all read the same numbers.

import type { QueueItem } from '../guardian-queue';

/** A sent-back item, or a co-post waiting for the athlete's OK (324), is
 *  the athlete's move, not the guardian's: it stays in
 *  the list (so nothing vanishes) but is never counted. */
export function isActionable(item: QueueItem): boolean {
  return item.kind !== 'waiting_on_child' && item.kind !== 'copost_waiting';
}

export interface NeedsCount {
  total: number;
  byAthlete: Record<string, number>;
}

/** Consent and login gaps are ONE thing to the guardian ("finish setup"). */
export function isSetupGap(item: QueueItem): item is Extract<QueueItem, { kind: 'consent_gap' | 'credentials_gap' }> {
  return item.kind === 'consent_gap' || item.kind === 'credentials_gap';
}

export function needsCount(items: QueueItem[]): NeedsCount {
  const byAthlete: Record<string, number> = {};
  const setupSeen = new Set<string>();
  let total = 0;
  for (const item of items) {
    if (!isActionable(item)) continue;
    if (isSetupGap(item)) {
      if (setupSeen.has(item.athlete.id)) continue;
      setupSeen.add(item.athlete.id);
    }
    total += 1;
    byAthlete[item.athlete.id] = (byAthlete[item.athlete.id] ?? 0) + 1;
  }
  return { total, byAthlete };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The menu card's one line: "1 post to review · 1 setup to finish".
 *  At most three parts; the rest folds into "n more". Empty → "All set". */
export function needsSummary(items: QueueItem[]): string {
  let review = 0;
  let requests = 0;
  let other = 0;
  const setup = new Set<string>();
  for (const item of items) {
    if (!isActionable(item)) continue;
    switch (item.kind) {
      case 'approve_post':
      case 'release_comment':
        review += 1;
        break;
      case 'follow_request':
      case 'contact_request':
      case 'roster_invite':
      case 'photo_consent':
      case 'calendar_invite':
      case 'control_ask':
      case 'cochat_request':
      case 'control_agreement':
      case 'club_coach':
      case 'ride_needed':
        requests += 1;
        break;
      case 'consent_gap':
      case 'credentials_gap':
        setup.add(item.athlete.id);
        break;
      default:
        other += 1;
    }
  }
  const parts: string[] = [];
  if (review) parts.push(`${plural(review, 'post', 'posts')} to review`);
  if (requests) parts.push(plural(requests, 'request', 'requests'));
  if (setup.size) parts.push(`${plural(setup.size, 'setup', 'setups')} to finish`);
  if (other) parts.push(`${other} more`);
  return parts.length ? parts.join(' · ') : 'All set';
}

/** "Maya", "Maya and Theo", "Maya, Theo and 2 more". */
export function athleteNamesLine(firstNames: string[]): string {
  const names = firstNames.filter(Boolean);
  if (names.length === 0) return 'Add your first athlete';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
