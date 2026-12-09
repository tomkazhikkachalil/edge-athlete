import { describe, it, expect } from 'vitest';
import { hasEveryPasswordClass, passwordProblem, PASSWORD_RULE } from '../auth/password-rule';
import { hasEveryPasswordClass as fromShadow, shadowPassword } from '../auth/shadow-password';

describe('the password a person chooses', () => {
  it('names the first thing missing, one at a time', () => {
    expect(passwordProblem('Ab1!')).toBe('Use at least 8 characters.');
    expect(passwordProblem('ABCDEFG1!')).toBe('Add a lowercase letter.');
    expect(passwordProblem('abcdefg1!')).toBe('Add a capital letter.');
    expect(passwordProblem('Abcdefgh!')).toBe('Add a number.');
    expect(passwordProblem('Abcdefg12')).toBe('Add a symbol, such as ! or #.');
    expect(passwordProblem('Abcdef1!')).toBeNull();
  });
  it('whatever passes has every class production asks for', () => {
    for (const p of ['Abcdef1!', 'zZ9#zZ9#', 'Soccer12 ok']) {
      expect(passwordProblem(p)).toBeNull();
      expect(hasEveryPasswordClass(p)).toBe(true);
    }
    expect(PASSWORD_RULE).toContain('symbol');
  });
  it('one definition: the shadow password helper uses the same check', () => {
    expect(fromShadow).toBe(hasEveryPasswordClass);
    expect(passwordProblem(shadowPassword())).toBeNull();
  });
});

import { readFileSync } from 'fs';
import { join } from 'path';

describe('every place a person sets a password asks the rule first', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  it('the activation link is checked BEFORE it is used up', () => {
    const src = read('src/app/api/auth/activate/route.ts');
    expect(src.indexOf('passwordProblem(password)')).toBeGreaterThan(-1);
    expect(src.indexOf('passwordProblem(password)')).toBeLessThan(src.indexOf('redeemGuardianInvite(admin'));
  });
  it('routes and screens', () => {
    for (const p of [
      'src/app/api/athlete-claim/[token]/route.ts',
      'src/app/api/auth/change-password/route.ts',
      'src/app/(app)/reset-password/page.tsx',
      'src/app/(app)/activate/[token]/page.tsx',
      'src/app/(app)/athlete-claim/[token]/page.tsx',
      'src/components/settings/SecuritySettings.tsx',
    ]) expect(read(p), p).toContain('passwordProblem(');
  });
  it('the child login lookup escapes the wildcard characters', () => {
    expect(read('src/app/api/auth/username-login/route.ts')).toContain("username.replace(/[\\\\%_]/g");
  });
});
