// The password rule for a password a PERSON chooses (Dec 8 2026). Zero
// imports: forms and routes share it.
//
// Production's Auth enforces Supabase's strictest policy (one lower, one
// upper, one digit, one symbol); staging's is weaker, so a form that only
// checked length passed every test and then failed on production with the
// provider's own sentence, sometimes after a single-use link was already
// spent. Every place a person sets a password asks this first.
//
// Not for a managed athlete's login (a short password or a PIN): that goes
// through storedPassword() in supervised-credentials.ts.

/** The four classes Supabase's strictest policy asks for. */
export function hasEveryPasswordClass(password: string): boolean {
  return /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);
}

export const PASSWORD_MIN_LENGTH = 8;

/** Shown under the field, before anything is sent. */
export const PASSWORD_RULE = 'At least 8 characters, with a lowercase letter, a capital letter, a number and a symbol.';

/** What is wrong with it, in a sentence; null when it is fine. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'Use at least 8 characters.';
  if (!/[a-z]/.test(password)) return 'Add a lowercase letter.';
  if (!/[A-Z]/.test(password)) return 'Add a capital letter.';
  if (!/[0-9]/.test(password)) return 'Add a number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Add a symbol, such as ! or #.';
  return null;
}
