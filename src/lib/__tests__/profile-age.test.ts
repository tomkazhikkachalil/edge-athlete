import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { ageForViewer, dobOf, SHOW_AGE_AUDIT_FIELD } from '../profiles/age';
import { auditFieldLabel, auditValueLabel } from '../family/controls';
import { athleteNotice } from '../family/athlete-notice';
import { computeMetricStats, type BodyMetricEntry } from '../../components/training/metric-stats';

// Tom, Dec 10 2026: a visitor sees the age as a number, never the birth date;
// a child's age only when a guardian turns it on; a body measurement is not a record.

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const TODAY = new Date('2026-12-10T12:00:00Z');

describe('who sees the age', () => {
  it('the owner\'s side always; a visitor on an adult profile; a visitor on a child\'s profile only with the guardian\'s switch', () => {
    const adult = { dob: '2008-06-01', supervised: false, guardianShowsAge: false };
    expect(ageForViewer(adult, true, TODAY)).toBe(18);
    expect(ageForViewer(adult, false, TODAY)).toBe(18);
    const child = { dob: '2014-12-11', supervised: true, guardianShowsAge: false };
    expect(ageForViewer(child, true, TODAY)).toBe(11);
    expect(ageForViewer(child, false, TODAY)).toBeNull();
    expect(ageForViewer({ ...child, guardianShowsAge: true }, false, TODAY)).toBe(11);
    // The birthday itself: 12 from that day on.
    expect(ageForViewer({ ...child, guardianShowsAge: true }, false, new Date('2026-12-11T00:00:00Z'))).toBe(12);
    // The switch means nothing on a profile no guardian manages.
    expect(ageForViewer({ ...adult, guardianShowsAge: false }, false, TODAY)).toBe(18);
    // No date of birth, or a bad one: no age for anyone.
    for (const dob of [null, undefined, '', 'soon']) expect(ageForViewer({ dob, supervised: false, guardianShowsAge: true }, true, TODAY)).toBeNull();
  });

  it('the date to work from: dob, else the legacy birthday', () => {
    expect(dobOf({ dob: '2008-06-01', birthday: '1999-01-01' })).toBe('2008-06-01');
    expect(dobOf({ dob: null, birthday: '1999-01-01' })).toBe('1999-01-01');
    expect(dobOf({})).toBeNull();
    expect(dobOf(null)).toBeNull();
  });

  it('the family\'s words for the switch: the feed and the athlete\'s notice', () => {
    expect(SHOW_AGE_AUDIT_FIELD).toBe('show_age');
    expect(auditFieldLabel('show_age')).toBe('age on the profile');
    expect([auditValueLabel('show_age', 'on'), auditValueLabel('show_age', 'off')]).toEqual(['Shown', 'Hidden']);
    const on = athleteNotice('controls_changed', 'Sam', { to: { show_age: 'on' } });
    expect(on?.message).toBe('Your age: shown on your profile, as a number. Your birth date is never shown.');
    expect(athleteNotice('controls_changed', 'Sam', { to: { show_age: 'off' } })?.message).toBe('Your age: hidden from visitors.');
  });

  it('source pins — the three routes a visitor reads never send the birth date', () => {
    const training = read('src/app/api/vitals/route.ts');
    expect(training).toMatch(/athleteBirthday: isOwner \? dob : null,/);
    expect(training).toMatch(/dob: isOwner \? profile\.dob \?\? null : null,/);
    expect(training).toMatch(/await ageForVisitors\(supabase, profileId, dob, profile\.supervision_state \?\? null\)/);
    const profile = read('src/app/api/profile/route.ts');
    expect(profile).toMatch(/OWNER_ONLY_FIELDS = \[[^\]]*'birthday', 'dob'/);
    expect(profile.indexOf('for (const f of OWNER_ONLY_FIELDS) delete shapedProfile[f];')).toBeLessThan(profile.indexOf('shapedProfile.age = await ageForVisitors('));
    const pub = read('src/app/api/public/profile/route.ts');
    expect(pub).toMatch(/dob: dobCol, \.\.\.profileFields \} = profile;/);
    expect(pub).toMatch(/delete \(profileFields as \{ birthday\?: unknown \}\)\.birthday;/);
    expect(pub).toMatch(/const age = await ageForVisitors\(supabase, profile\.id, dobCol\);/);
    // The public page and the Training card print the number they were sent.
    expect(read('src/app/(app)/u/[username]/page.tsx')).not.toMatch(/formatAge|profile\.dob/);
    expect(read('src/components/TrainingTab.tsx')).not.toMatch(/formatAge/);
  });

  it('source pins — the guardian\'s switch: one writer, a full guardian only, its own change, the lock, the feed; the browser cannot touch the table', () => {
    const server = read('src/lib/profiles/age-server.ts');
    expect(server).toMatch(/export async function setGuardianShowsAge\(admin: Admin, actorId: string, profileId: string, show: boolean\)/);
    expect(server).toMatch(/return !error && \(row as \{ show_age\?: boolean \| null \} \| null\)\?\.show_age === true;/);
    expect(server).toMatch(/field: SHOW_AGE_AUDIT_FIELD,/);
    // A failed read of the profile hides the age.
    expect(server).toMatch(/if \(error\) return null;/);
    const route = read('src/app/api/guardian/athletes/[profileId]/controls/route.ts');
    expect(route).toMatch(/typeof body\.showAge !== 'boolean' \|\| body\.rows !== undefined \|\| body\.preset !== undefined \|\| body\.weightSuggestions !== undefined/);
    expect(route.indexOf("requireProfileRole(request, profileId, 'manage_privacy')")).toBeLessThan(route.indexOf('body.showAge !== undefined'));
    expect(route).toMatch(/setGuardianShowsAge\(admin, actor\.id, profileId, body\.showAge\)/);
    // Nothing else writes the table.
    expect(read('src/app/api/profile/route.ts')).not.toMatch(/guardian_profile_switches|setGuardianShowsAge/);
    const sql = read('database/migrations/339_guardian_show_age.sql');
    expect(sql).toMatch(/show_age boolean NOT NULL DEFAULT false,/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.guardian_profile_switches FROM PUBLIC, anon, authenticated;/);
    expect(sql).not.toMatch(/GRANT [A-Z, ]+ ON TABLE public\.guardian_profile_switches TO (anon|authenticated)/);
    expect(sql).toMatch(/'weight_suggestions', 'show_age'\)\);/);
  });
});

describe('a body measurement is not a record', () => {
  const row = (id: string, metric_key: string, value: number, recorded_at: string): BodyMetricEntry => ({
    id, profile_id: 'p', metric_key, metric_category: 'body', metric_label: metric_key, value, value_display: null,
    unit: 'x', notes: null, source: 'manual', recorded_at, created_at: recorded_at, linked_post_id: null,
  });

  it('height, weight, wingspan and body fat have no best and no badge, with one entry or many', () => {
    for (const key of ['height', 'weight', 'wingspan', 'body_fat']) {
      const one = computeMetricStats(key, [row('a', key, 70, '2026-01-01')]);
      expect(one).toMatchObject({ best: null, isCurrentBest: false });
      const many = computeMetricStats(key, [row('a', key, 70, '2026-01-01'), row('b', key, 72, '2026-06-01')]);
      expect(many).toMatchObject({ best: null, isCurrentBest: false });
      expect(many?.latest.id).toBe('b');
    }
  });

  it('a test still has one: the best by its direction, and the badge when the latest is the best', () => {
    const jump = computeMetricStats('vertical_jump', [row('a', 'vertical_jump', 24, '2026-01-01'), row('b', 'vertical_jump', 28, '2026-06-01')]);
    expect(jump?.best?.id).toBe('b');
    expect(jump?.isCurrentBest).toBe(true);
    const dash = computeMetricStats('40_yard_dash', [row('a', '40_yard_dash', 4.8, '2026-01-01'), row('b', '40_yard_dash', 5.0, '2026-06-01')]);
    expect(dash?.best?.id).toBe('a');
    expect(dash?.isCurrentBest).toBe(false);
  });
});
