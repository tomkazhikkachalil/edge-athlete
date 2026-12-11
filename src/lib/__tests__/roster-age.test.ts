import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { rosterBirthFields, withRosterBirthFields } from '../family/roster-age';

// Tom, Dec 11 2026: a view-only family seat gets the child's age, never the
// birth date. The date is stripped on the server, by the seat on each row.

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const TODAY = new Date('2026-12-11T12:00:00Z');

describe('the family roster and the birth date', () => {
  it('a full guardian gets the date and the age; any other seat the age only', () => {
    expect(rosterBirthFields('guardian', '2014-06-15', TODAY)).toEqual({ age: 12, dobKnown: true, dob: '2014-06-15' });
    for (const role of ['viewer', 'supervised', 'coach', '', null, undefined]) {
      const fields = rosterBirthFields(role, '2014-06-15', TODAY);
      expect(fields).toEqual({ age: 12, dobKnown: true });
      expect('dob' in fields).toBe(false);
    }
  });

  it('no date on file: no age, and it says so', () => {
    expect(rosterBirthFields('guardian', null, TODAY)).toEqual({ age: null, dobKnown: false, dob: null });
    expect(rosterBirthFields('viewer', undefined, TODAY)).toEqual({ age: null, dobKnown: false });
  });

  it('the row keeps everything else and loses the date for a view-only seat', () => {
    const row = { id: 'a', first_name: 'Maya', dob: '2014-12-12', visibility: 'private' };
    const viewer = withRosterBirthFields(row, 'viewer', TODAY);
    expect(viewer).toEqual({ id: 'a', first_name: 'Maya', visibility: 'private', age: 11, dobKnown: true });
    expect(JSON.stringify(viewer)).not.toContain('2014-12-12');
    expect(withRosterBirthFields(row, 'guardian', TODAY).dob).toBe('2014-12-12');
    // The row passed in is not changed: the server still compares it with the household policy.
    expect(row.dob).toBe('2014-12-12');
  });

  it('the roster route shapes every row through it, and no screen reads the date for an age', () => {
    const route = read('src/app/api/guardian/athletes/route.ts');
    expect(route).toContain('...withRosterBirthFields(a, seatRole.get(a.id), today)');
    expect(route).not.toMatch(/athletes\.map\(\(a, i\) => \(\{\s*\.\.\.a,/);
    for (const file of [
      'src/components/family/FamilyHome.tsx',
      'src/components/family/athlete-page-bits.tsx',
      'src/app/(app)/app/guardian/page.tsx',
      'src/app/(app)/app/guardian/athlete/[profileId]/page.tsx',
    ]) {
      expect(read(file), file).not.toMatch(/formatAge\(|ageInYears\(/);
    }
    expect(read('src/components/orgs/RegistrationWizard.tsx')).toContain('targetChild?.dobKnown === true');
  });
});
