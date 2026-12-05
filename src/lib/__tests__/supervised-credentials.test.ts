import { describe, it, expect, vi } from 'vitest';

vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret-key');

import {
  isPinShaped,
  derivePinPassword,
  derivePinPasswordLegacy,
  loginCandidates,
  storedPassword,
  validateSupervisedHandle,
} from '../supervised-credentials';

describe('isPinShaped', () => {
  it('accepts 4-6 digits only', () => {
    expect(isPinShaped('1234')).toBe(true);
    expect(isPinShaped('123456')).toBe(true);
    expect(isPinShaped('123')).toBe(false);
    expect(isPinShaped('1234567')).toBe(false);
    expect(isPinShaped('12a4')).toBe(false);
    expect(isPinShaped('password')).toBe(false);
  });
});

describe('derivePinPassword', () => {
  it('is deterministic per profile+pin and differs across profiles/pins', () => {
    const a = derivePinPassword('profile-1', '1234');
    expect(derivePinPassword('profile-1', '1234')).toBe(a);
    expect(derivePinPassword('profile-2', '1234')).not.toBe(a);
    expect(derivePinPassword('profile-1', '4321')).not.toBe(a);
  });

  it('never contains the raw pin and meets Supabase minimum length', () => {
    const derived = derivePinPassword('profile-1', '1234');
    expect(derived).not.toContain('1234');
    expect(derived.length).toBeGreaterThanOrEqual(6);
  });
});

describe('what is stored passes production\'s password policy (Dec 5 2026)', () => {
  const every = (p: string) => /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p);
  it('a PIN always derives a password with every class, for many profiles and PINs', () => {
    for (let i = 0; i < 400; i++) expect(every(derivePinPassword(`profile-${i}`, String(1000 + i)))).toBe(true);
  });
  it('a derived string that already passed is unchanged, so a login that works today still does', () => {
    for (let i = 0; i < 400; i++) {
      const legacy = derivePinPasswordLegacy(`profile-${i}`, '1234');
      if (every(legacy)) expect(derivePinPassword(`profile-${i}`, '1234')).toBe(legacy);
    }
  });
  it('a typed password: kept when it has every class, suffixed when not', () => {
    expect(storedPassword('Soccer12!')).toBe('Soccer12!');
    expect(storedPassword('soccer12')).toBe('soccer12Aa1!');
    expect(every(storedPassword('soccer12'))).toBe(true);
  });
  it('sign-in tries every spelling a secret may be stored as', () => {
    expect(loginCandidates('p', 'soccer12')).toEqual(['soccer12', 'soccer12Aa1!']);
    expect(loginCandidates('p', 'Soccer12!')).toEqual(['Soccer12!']);
    const pin = loginCandidates('p', '482915');
    expect(pin[0]).toBe(derivePinPassword('p', '482915'));
    expect(pin).toContain(derivePinPasswordLegacy('p', '482915'));
    expect(pin).toContain('482915');
    expect(pin).toContain('482915Aa1!');
  });
});

describe('validateSupervisedHandle', () => {
  it('blocks full-name handles', () => {
    expect(validateSupervisedHandle('emma.smith', 'Emma', 'Smith', 2015).ok).toBe(false);
    expect(validateSupervisedHandle('emmasmith22', 'Emma', 'Smith', 2015).ok).toBe(false);
  });

  it('blocks name + birth-year combinations', () => {
    expect(validateSupervisedHandle('emma2015', 'Emma', 'Smith', 2015).ok).toBe(false);
    expect(validateSupervisedHandle('smith.15', 'Emma', 'Smith', 2015).ok).toBe(false);
  });

  it('allows safe handles', () => {
    expect(validateSupervisedHandle('speedy.striker', 'Emma', 'Smith', 2015).ok).toBe(true);
    expect(validateSupervisedHandle('em.golfs', 'Emma', 'Smith', 2015).ok).toBe(true);
    expect(validateSupervisedHandle('ace2015', 'Emma', 'Smith', 2015).ok).toBe(true); // year w/o name
  });

  it('tolerates missing dob year', () => {
    expect(validateSupervisedHandle('emma2015', 'Emma', 'Smith', null).ok).toBe(true);
  });
});
