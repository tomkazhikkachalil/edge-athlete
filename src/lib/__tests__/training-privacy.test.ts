import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_TRAINING_PRIVACY,
  parseTrainingPrivacy,
  aspectHidden,
  filterTrainingRows,
  profileForTrainingReader,
} from '../training-privacy';

const row = (metric_category: string) => ({ metric_category });

describe('parseTrainingPrivacy', () => {
  it('null/undefined/malformed → all visible (today\'s behavior)', () => {
    expect(parseTrainingPrivacy(null)).toEqual(DEFAULT_TRAINING_PRIVACY);
    expect(parseTrainingPrivacy(undefined)).toEqual(DEFAULT_TRAINING_PRIVACY);
    expect(parseTrainingPrivacy('nope')).toEqual(DEFAULT_TRAINING_PRIVACY);
    expect(parseTrainingPrivacy([true])).toEqual(DEFAULT_TRAINING_PRIVACY);
    expect(parseTrainingPrivacy(42)).toEqual(DEFAULT_TRAINING_PRIVACY);
  });

  it('reads valid keys, fills the rest false', () => {
    expect(parseTrainingPrivacy({ hidden: true })).toEqual({
      hidden: true, body: false, records: false, workouts: false,
    });
    expect(parseTrainingPrivacy({ body: true, workouts: true })).toEqual({
      hidden: false, body: true, records: false, workouts: true,
    });
  });

  it('drops unknown keys and rejects non-boolean values wholesale', () => {
    const parsed = parseTrainingPrivacy({ hidden: true, evil: 'yes' });
    expect(parsed).toEqual({ hidden: true, body: false, records: false, workouts: false });
    expect('evil' in parsed).toBe(false);
    // A non-boolean value fails validation → safe all-visible default
    expect(parseTrainingPrivacy({ hidden: 'true' })).toEqual(DEFAULT_TRAINING_PRIVACY);
  });

  it('returns a fresh object every call (no shared mutable default)', () => {
    const a = parseTrainingPrivacy(null);
    a.hidden = true;
    expect(parseTrainingPrivacy(null).hidden).toBe(false);
  });
});

describe('aspectHidden', () => {
  it('owners always see everything', () => {
    const all = { hidden: true, body: true, records: true, workouts: true };
    expect(aspectHidden(all, 'body', true)).toBe(false);
    expect(aspectHidden(all, 'workouts', true)).toBe(false);
  });

  it('master hidden covers every aspect for non-owners', () => {
    const p = { ...DEFAULT_TRAINING_PRIVACY, hidden: true };
    expect(aspectHidden(p, 'body', false)).toBe(true);
    expect(aspectHidden(p, 'records', false)).toBe(true);
    expect(aspectHidden(p, 'workouts', false)).toBe(true);
  });

  it('aspects gate independently', () => {
    const p = { ...DEFAULT_TRAINING_PRIVACY, workouts: true };
    expect(aspectHidden(p, 'workouts', false)).toBe(true);
    expect(aspectHidden(p, 'body', false)).toBe(false);
    expect(aspectHidden(p, 'records', false)).toBe(false);
  });
});

describe('profileForTrainingReader (a profile row for a reader who is not the athlete)', () => {
  const profile = { id: 'p', first_name: 'Maya', height_cm: 178, weight_kg: 80.7, weight_display: 178, weight_unit: 'lbs' };

  it('the privacy settings never leave, whatever they say', () => {
    for (const stored of [null, { hidden: false, body: false, records: true, workouts: true }]) {
      const out = profileForTrainingReader({ ...profile, vitals_privacy: stored }, false);
      expect('vitals_privacy' in out).toBe(false);
      expect(out).toMatchObject(profile);
    }
  });

  it('body measurements private, or all of Training: height and weight leave as null', () => {
    for (const stored of [{ hidden: false, body: true, records: false, workouts: false }, { hidden: true, body: false, records: false, workouts: false }]) {
      expect(profileForTrainingReader({ ...profile, vitals_privacy: stored }, false)).toEqual({ id: 'p', first_name: 'Maya', height_cm: null, weight_kg: null, weight_display: null, weight_unit: null });
    }
  });

  it('a full guardian keeps the body fields and still never the settings', () => {
    const out = profileForTrainingReader({ ...profile, vitals_privacy: { hidden: true, body: true, records: true, workouts: true } }, true);
    expect(out).toEqual(profile);
  });

  it('the profile route applies it to every reader who is not the athlete', () => {
    const route = readFileSync(join(process.cwd(), 'src/app/api/profile/route.ts'), 'utf8');
    expect(route).toMatch(/shapedProfile = profileForTrainingReader\(profile, guardianReads\);/);
  });
});

describe('filterTrainingRows', () => {
  const rows = [row('body'), row('strength'), row('conditioning'), row('speed')];

  it('owner keeps everything even when all-hidden', () => {
    const all = { hidden: true, body: true, records: true, workouts: true };
    expect(filterTrainingRows(rows, all, true)).toHaveLength(4);
  });

  it('master hidden empties the list for non-owners', () => {
    expect(filterTrainingRows(rows, { ...DEFAULT_TRAINING_PRIVACY, hidden: true }, false)).toEqual([]);
  });

  it('a body row (the weigh-in history) never reaches a non-owner; records drops the rest', () => {
    const bodyOnly = filterTrainingRows(rows, { ...DEFAULT_TRAINING_PRIVACY, body: true }, false);
    expect(bodyOnly.map(r => r.metric_category)).toEqual(['strength', 'conditioning', 'speed']);

    const recordsOnly = filterTrainingRows(rows, { ...DEFAULT_TRAINING_PRIVACY, records: true }, false);
    expect(recordsOnly).toEqual([]);

    const both = filterTrainingRows(
      rows,
      { ...DEFAULT_TRAINING_PRIVACY, body: true, records: true },
      false
    );
    expect(both).toEqual([]);
  });

  it('all-visible passes every row but the body ones (Task G, Dec 15 2026: the weigh-in history is the athlete\'s alone)', () => {
    expect(filterTrainingRows(rows, DEFAULT_TRAINING_PRIVACY, false).map(r => r.metric_category)).toEqual(['strength', 'conditioning', 'speed']);
  });
});
