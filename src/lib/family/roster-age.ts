import { ageInYears } from './controls';

/**
 * What the family roster says about a child's birth date, by the caller's
 * seat (Dec 11 2026, Tom's rule). Every seat gets the age as a number and
 * whether a date is on file. Only a full guardian seat gets the date itself:
 * a view-only seat never receives it.
 */
export interface RosterBirthFields {
  age: number | null;
  dobKnown: boolean;
  dob?: string | null;
}

export function rosterBirthFields(
  role: string | null | undefined,
  dob: string | null | undefined,
  today: Date
): RosterBirthFields {
  const fields: RosterBirthFields = { age: ageInYears(dob, today), dobKnown: !!dob };
  if (role === 'guardian') fields.dob = dob ?? null;
  return fields;
}

/** A roster row with the birth date replaced by what the seat may know. */
export function withRosterBirthFields<T extends { dob?: string | null }>(
  row: T,
  role: string | null | undefined,
  today: Date
): Omit<T, 'dob'> & RosterBirthFields {
  const { dob, ...rest } = row;
  return { ...rest, ...rosterBirthFields(role, dob, today) };
}
