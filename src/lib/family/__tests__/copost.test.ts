import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  COPOST_PENDING, isHeldStatus, okSwitch, waitsForAthlete, mayAnswerCoPost, isCoPost,
  firstNameOf, coPostByline, slideLabel, managedWithLine,
} from '../copost';
import { fromStatLinePost } from '../../performance/map';

describe('co-posting rules', () => {
  it('the switch exists only for an athlete who can sign in, and starts on', () => {
    expect(okSwitch(true)).toEqual({ shown: true, defaultOn: true });
    expect(okSwitch(false)).toEqual({ shown: false, defaultOn: false });
  });

  it('a post waits only when a guardian posts for an athlete, asked, and the athlete has a login', () => {
    expect(waitsForAthlete({ actingAs: true, askedFirst: true, hasLogin: true })).toBe(true);
    expect(waitsForAthlete({ actingAs: true, askedFirst: false, hasLogin: true })).toBe(false);
    expect(waitsForAthlete({ actingAs: true, askedFirst: true, hasLogin: false })).toBe(false);
    expect(waitsForAthlete({ actingAs: false, askedFirst: true, hasLogin: true })).toBe(false);
  });

  it('only the athlete answers, only while it waits', () => {
    expect(mayAnswerCoPost({ sessionUserId: 'kid', postProfileId: 'kid', status: COPOST_PENDING })).toBe(true);
    expect(mayAnswerCoPost({ sessionUserId: 'parent', postProfileId: 'kid', status: COPOST_PENDING })).toBe(false);
    expect(mayAnswerCoPost({ sessionUserId: 'kid', postProfileId: 'kid', status: 'published' })).toBe(false);
    expect(mayAnswerCoPost({ sessionUserId: 'kid', postProfileId: 'kid', status: 'pending_approval' })).toBe(false);
  });

  it('both names only on a post someone else made', () => {
    expect(isCoPost({ profileId: 'kid', createdById: 'parent' })).toBe(true);
    expect(isCoPost({ profileId: 'kid', createdById: null })).toBe(false);
    expect(isCoPost({ profileId: 'kid', createdById: 'kid' })).toBe(false);
  });

  it('wording', () => {
    expect(coPostByline('Jordan')).toBe('with Jordan · Guardian');
    expect(slideLabel('Maya', true)).toBe('Slide to send to Maya');
    expect(slideLabel('Maya', false)).toBe('Slide to post');
    expect(firstNameOf({ first_name: ' Jordan ' }, 'x')).toBe('Jordan');
    expect(firstNameOf({ full_name: 'Jordan Lee' }, 'x')).toBe('Jordan');
    expect(firstNameOf(null, 'a guardian')).toBe('a guardian');
    expect(managedWithLine([])).toBeNull();
    expect(managedWithLine(['Jordan'])).toBe('Managed with Jordan');
    expect(managedWithLine(['Jordan', 'Alex'])).toBe('Managed with Jordan and Alex');
    expect(managedWithLine(['Jordan', 'Alex', 'Sam'])).toBe('Managed with Jordan, Alex and 1 more');
  });

  it('a held post is never counted: both held statuses', () => {
    expect(isHeldStatus('pending_approval')).toBe(true);
    expect(isHeldStatus(COPOST_PENDING)).toBe(true);
    expect(isHeldStatus('published')).toBe(false);
    expect(isHeldStatus(null)).toBe(false);
    const line = { id: 'p', profile_id: 'kid', sport_key: 'basketball', created_at: '2026-12-03T10:00:00Z', stats_data: { type: 'stat_line', stats: { points: 12 } } };
    expect(fromStatLinePost({ ...line, status: COPOST_PENDING } as never)).toBeNull();
  });
});

describe('co-posting: the server path is pinned (324)', () => {
  const route = readFileSync('src/app/api/posts/route.ts', 'utf8');
  const sql = readFileSync('database/migrations/324_family_copost.sql', 'utf8');

  it('the status exists', () => {
    expect(sql).toMatch(/posts_status_check[\s\S]*'pending_athlete_ok'/);
  });
  it('a waiting co-post writes no tag rows, and ONE place publishes it', () => {
    expect(route).toMatch(/!body\.__pendingAthleteOk && taggedProfiles && taggedProfiles\.length > 0/);
    expect(route).toMatch(/Array\.isArray\(taggedProfiles\) && existingPost\.status !== COPOST_PENDING/);
    expect(route).not.toMatch(/\.eq\('status', COPOST_PENDING\)/);
    const writer = readFileSync('src/lib/family/copost-server.ts', 'utf8');
    expect(writer).toMatch(/\.eq\('profile_id', athleteId\)\s*\.eq\('status', COPOST_PENDING\)/);
  });
  it('only the athlete answers; a guardian approve never touches it', () => {
    expect(route).toMatch(/mayAnswerCoPost\(\{ sessionUserId: user\.id, postProfileId: post\.profile_id, status: post\.status \}\)/);
    expect(route).toMatch(/post\.status !== 'pending_approval'/);
  });
});
