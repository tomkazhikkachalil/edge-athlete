import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  NOTIFICATION_TYPE_META,
  getNotificationIcon,
  notificationTab,
} from '../notification-registry';

/** The latest full re-declaration of notifications_type_check in
 *  database/migrations/. Every re-ADD since 003 repeats the constraint name
 *  and the complete literal list, so the highest-numbered matching file IS
 *  the live CHECK. Parsing it (instead of keeping a literal copy here) is
 *  what makes "a migration adds a type" fail `npm run verify` until the type
 *  is registered — a copy only fails if someone remembers to update it. */
function liveCheckTypes(): { file: string; types: string[] } {
  const dir = path.join(process.cwd(), 'database', 'migrations');
  const pattern = /notifications_type_check CHECK \(type IN \(([\s\S]*?)\)\)/;
  const files = fs
    .readdirSync(dir)
    .filter(f => /^\d+_.+\.sql$/.test(f))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

  let latest: { file: string; types: string[] } | null = null;
  for (const file of files) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const match = text.match(pattern);
    if (!match) continue;
    const types = [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    if (types.length > 0) latest = { file, types };
  }
  if (!latest) {
    throw new Error(
      'No migration matched the notifications_type_check pattern — if the constraint was renamed or reshaped, update this parser.'
    );
  }
  return latest;
}

describe('notification registry ↔ DB CHECK parity', () => {
  it('registry keys equal the latest notifications_type_check list exactly', () => {
    const { file, types } = liveCheckTypes();
    const dbTypes = [...types].sort();
    const registryTypes = Object.keys(NOTIFICATION_TYPE_META).sort();
    // A mismatch means a migration added/removed a type without updating
    // src/lib/notification-registry.ts (or vice versa). Latest source: `file`.
    expect(registryTypes, `parsed from ${file}`).toEqual(dbTypes);
  });

  it('the DB list has no duplicates', () => {
    const { types } = liveCheckTypes();
    expect(new Set(types).size).toBe(types.length);
  });
});

describe('tab buckets (behavior frozen from the pre-registry literal arrays)', () => {
  const bucket = (tab: string | null) =>
    Object.entries(NOTIFICATION_TYPE_META)
      .filter(([, meta]) => meta.tab === tab)
      .map(([type]) => type)
      .sort();

  it('follow', () => {
    expect(bucket('follow')).toEqual(['follow_accepted', 'follow_request', 'new_follower']);
  });

  it('engagement', () => {
    expect(bucket('engagement')).toEqual(['comment', 'comment_reply', 'like', 'mention', 'tag']);
  });

  it('system', () => {
    expect(bucket('system')).toEqual([
      'achievement',
      'athlete_added',
      // Authority (mig 240): Edge Athlete support changed who runs a club, league or event.
      'authority_notice',
      'calendar_alert',
      'club_update',
      'comment_approval_result',
      // Family console Controls (mig 323).
      'comment_heads_up',
      'comment_pending_approval',
      'consent_result',
      'control_ask',
      'control_ask_result',
      'copost_request',
      'copost_result',
      'event_cancelled',
      'event_invite',
      'event_response',
      'event_update',
      // Support & Reporting, Spec 2 (mig 223): the reported user's notice.
      'moderation_notice',
      'post_approval_result',
      'post_heads_up',
      'post_pending_approval',
      'safety_alert',
      'system_announcement',
      'team_update',
      'transfer_update',
    ]);
  });

  it('All/Unread-only (tab: null) — the types no named tab listed', () => {
    expect(bucket(null)).toEqual([
      'affiliation_invite',
      'affiliation_update',
      'carpool_offer',
      'carpool_update',
      'challenge',
      'challenge_result',
      'club_join',
      'club_request_result',
      'competition_entry_decided',
      'competition_entry_pending',
      // Phase 6 R4 (mig 168): result disputes.
      'contest_dispute_raised',
      'contest_dispute_resolved',
      'event_reminder',
      'follow_request_guardian',
      'follow_update',
      // Phase 6d W2 (mig 173): golf league bells.
      'golf_league_round_confirmed',
      'golf_league_round_counted',
      'golf_league_window_closing',
      'group_invite',
      'group_update',
      'guardian_invite',
      'league_join',
      'league_request_result',
      'league_update',
      'new_message',
      // Onboarding v2 (mig 179): an org asked to be listed — the admin bell.
      'org_listing_request',
      // Phase 5 (mig 163): the registration lifecycle.
      'org_registration_placed',
      'org_registration_received',
      'org_registration_released',
      // Org staff program (mig 178): staff invite / accept / revoke.
      'org_staff_accepted',
      'org_staff_invite',
      'org_staff_revoked',
      'profile_change',
      'roster_invite',
      'session_reminder',
      // Program 2 D (mig 187): a visitor's org-site form — the owner's bell.
      'site_form_submission',
      // Events program (mig 205): the sport_event_* family.
      'sport_event_invite',
      'sport_event_live',
      // Phase 3 (mig 213): the match bells (set · won · lost by metadata.kind).
      'sport_event_match',
      // Phase 2b (mig 210): the day-before reminder.
      'sport_event_reminder',
      'sport_event_request',
      'sport_event_request_decision',
      'sport_event_results',
      'tag_alert',
      // Teams & divisions (mig 242): the team roster bell.
      'team_roster',
      // Support & Reporting, Spec 1 (mig 222): the ticket bells.
      'ticket_critical',
      'ticket_update',
    ]);
  });
});

describe('lookups and fallbacks', () => {
  it('icons resolve; absent icons and unknown types fall to fa-bell', () => {
    expect(getNotificationIcon('like')).toBe('heart');
    expect(getNotificationIcon('transfer_update')).toBe('right-left');
    expect(getNotificationIcon('event_invite')).toBe('bell'); // never had a case
    expect(getNotificationIcon('not_a_type')).toBe('bell');
  });

  it('unknown types belong to no named tab (All/Unread reachability preserved)', () => {
    expect(notificationTab('not_a_type')).toBeNull();
    expect(notificationTab('like')).toBe('engagement');
  });
});
