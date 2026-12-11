import { describe, expect, it } from 'vitest';
import { homeRoute } from '../home-route';

const STAMP = '2026-12-01T00:00:00Z';

describe('homeRoute: where `/` sends a signed-in account', () => {
  it('an onboarded account goes home at once, from the remembered copy too', () => {
    for (const checked of [false, true]) {
      expect(homeRoute({ user_type: 'athlete', onboarded_at: STAMP }, checked)).toBe('/athlete');
      expect(homeRoute({ user_type: 'organizer', onboarded_at: STAMP }, checked)).toBe('/feed');
      expect(homeRoute({ user_type: 'parent', onboarded_at: STAMP }, checked)).toBe('/app/guardian');
    }
  });

  it('a "not onboarded" answer waits for the fresh read: the copy may be older than the first run', () => {
    expect(homeRoute({ user_type: 'athlete', onboarded_at: null }, false)).toBeNull();
    expect(homeRoute({ user_type: 'organizer', onboarded_at: null }, false)).toBeNull();
    expect(homeRoute({ user_type: 'parent', onboarded_at: null }, false)).toBeNull();
    expect(homeRoute({ onboarded_at: null }, false)).toBeNull();
  });

  it('once the fresh read has landed, a first run goes to its own door', () => {
    expect(homeRoute({ user_type: 'athlete', onboarded_at: null }, true)).toBe('/onboarding');
    expect(homeRoute({ onboarded_at: null }, true)).toBe('/onboarding');
    expect(homeRoute({ user_type: 'organizer', onboarded_at: null }, true)).toBe('/club/start');
    expect(homeRoute({ user_type: 'parent', onboarded_at: null }, true)).toBe('/app/guardian/add-athlete');
  });

  it('a scout and a managed athlete never depend on the stamp, so they never wait', () => {
    for (const checked of [false, true]) {
      expect(homeRoute({ user_type: 'scout', onboarded_at: null }, checked)).toBe('/app/scout');
      expect(homeRoute({ user_type: 'athlete', onboarded_at: null, supervision_state: 'supervised' }, checked)).toBe('/athlete');
    }
  });

  it('supervision only counts for an athlete account', () => {
    expect(homeRoute({ user_type: 'organizer', onboarded_at: null, supervision_state: 'supervised' }, true)).toBe('/club/start');
    expect(homeRoute({ user_type: 'parent', onboarded_at: null, supervision_state: 'supervised' }, true)).toBe('/app/guardian/add-athlete');
  });
});
