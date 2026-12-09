import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';
import { loosensPublicListing, publicListingAnswer, publicListingOf, storedPublicListing } from '../public-listing';
import { agreementWords, activityLine } from '../managers';
import { athleteNotice } from '../athlete-notice';
import { recordArea } from '../record';

describe('how a managed athlete appears on public team pages', () => {
  it('nothing saved is today: shown, masked', () => {
    expect(publicListingOf(null)).toBe('masked');
    expect(publicListingOf('nonsense')).toBe('masked');
    expect(storedPublicListing('masked')).toBeNull();
    expect(storedPublicListing('hidden')).toBe('hidden');
  });
  it('hidden when the guardian said so, and whenever the account is locked', () => {
    expect(publicListingAnswer({ setting: 'masked', locked: false })).toBe('shown-masked');
    expect(publicListingAnswer({ setting: 'hidden', locked: false })).toBe('hidden');
    expect(publicListingAnswer({ setting: 'masked', locked: true })).toBe('hidden');
  });
  it('showing them again is the loosening; hiding never waits', () => {
    expect(loosensPublicListing('hidden', 'masked')).toBe(true);
    expect(loosensPublicListing('masked', 'hidden')).toBe(false);
    expect(loosensPublicListing('masked', 'masked')).toBe(false);
  });
  it('the words: the other guardian, Recent, and the athlete', () => {
    expect(agreementWords({ publicListing: 'masked' }, 'Jordan', 'Maya').ask).toBe('Jordan wants Maya shown on public team pages again');
    expect(activityLine('public_listing_changed', 'Jordan', 'Maya', { setting: 'hidden' })).toBe('Jordan took Maya off public team pages');
    expect(recordArea('public_listing_changed')).toBe('Safety');
    expect(athleteNotice('public_listing_changed', 'Jordan', { setting: 'hidden' })?.title).toBe('You are no longer shown on public team pages');
    expect(athleteNotice('public_listing_changed', 'Jordan', { setting: 'masked' })?.message).toContain('First name and last initial');
  });
  it('public pages do not read it yet: the builder wires it in (the spec says so)', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap(f => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
    });
    const root = join(process.cwd(), 'src');
    const users = [...walk(join(root, 'app', '(public)')), ...walk(join(root, 'lib', 'org-sites'))].filter(p => readFileSync(p, 'utf8').includes('publicListingFor'));
    expect(users).toEqual([]);
  });
});
