import { describe, it, expect } from 'vitest';
import { athleteNotice, ATHLETE_LEVEL, managedBanner, zoneWord } from '../athlete-notice';

describe('what a managed athlete is told (Tom, Dec 8 2026: plainly)', () => {
  it('a lock and an unlock, in the athlete\'s own second person', () => {
    const locked = athleteNotice('locked', 'Jordan');
    expect(locked?.title).toBe('Jordan locked your account');
    expect(locked?.message).toContain('Nothing was deleted');
    expect(athleteNotice('unlocked', 'Jordan')?.title).toBe('Jordan unlocked your account');
  });
  it('quiet hours: the window in clock words, and off', () => {
    expect(athleteNotice('quiet_changed', 'Jordan', { start: '21:00', end: '07:00' })?.title).toBe('Quiet hours are 9 pm to 7 am');
    expect(athleteNotice('quiet_changed', 'Jordan', { start: '21:30', end: '06:45' })?.title).toBe('Quiet hours are 9:30 pm to 6:45 am');
    expect(athleteNotice('quiet_changed', 'Jordan', { off: true })?.title).toBe('Jordan turned off quiet hours');
    expect(athleteNotice('quiet_changed', 'Jordan', {})?.title).toBe('Your quiet hours changed');
  });
  it('Controls: which rows, with "Your own" (never "Their own")', () => {
    const n = athleteNotice('controls_changed', 'Jordan', { rows: ['control_posts'], to: { posts: 'their_own', chats_adults: 'together' } });
    expect(n?.message).toBe('Posts: Your own. Chats with adults: Together.');
    expect(ATHLETE_LEVEL.their_own).toBe('Your own');
    expect(athleteNotice('controls_changed', 'Jordan', { rows: ['control_posts'] })?.message).toBe('See what changed in Settings.');
  });
  it('chats, rides, the share card, live, emergency info, who manages', () => {
    expect(athleteNotice('chat_joined', 'Jordan')?.title).toBe('Jordan joined one of your chats');
    expect(athleteNotice('chat_declined', 'Jordan')?.title).toBe('Jordan said no to a chat');
    expect(athleteNotice('ride_taken', 'Alex', { event: 'Practice' })?.title).toBe('Alex is taking you to Practice');
    expect(athleteNotice('ride_cleared', 'Alex', {})?.title).toBe('Alex is no longer taking you');
    expect(athleteNotice('share_card_made', 'Jordan', { days: 30 })?.message).toContain('30 days');
    expect(athleteNotice('share_card_off', 'Jordan')?.title).toContain('turned off');
    expect(athleteNotice('live_changed', 'Jordan')?.title).toContain('live game');
    expect(athleteNotice('live_changed', 'Jordan', { watch: 'fans' })?.title).toBe('Who can watch your live games: your fans only');
    expect(athleteNotice('live_changed', 'Jordan', { location: 'after' })?.title).toBe('The place of your live games: shown after the game');
    expect(athleteNotice('emergency_changed', 'Jordan', { setting: 'during_events' })?.title).toContain('can see');
    expect(athleteNotice('emergency_changed', 'Jordan', { setting: 'never' })?.title).toContain('no longer');
    expect(athleteNotice('manager_added', 'Gran', { name: 'Gran' })?.title).toBe('Gran now helps manage your account');
    expect(athleteNotice('manager_removed', 'Jordan', { name: 'Gran' })?.title).toBe('Gran no longer manages your account');
  });
  it('never told: what the adults decide between themselves, and what already has its own notice', () => {
    for (const kind of [
      'agreement_asked', 'agreement_agreed', 'agreement_declined', 'decide_switch', 'abilities_changed', 'record_exported',
      'ride_asked', 'club_verified_changed', 'coach_noted', 'emergency_viewed',
      'post_approved', 'post_declined', 'post_sent_back', 'comment_approved', 'comment_declined', 'comment_sent_back',
      'fan_allowed', 'fan_declined', 'ask_allowed', 'ask_declined', 'invite_accepted', 'invite_declined', 'nonsense',
    ]) expect(athleteNotice(kind, 'Jordan', { name: 'Gran' }), kind).toBeNull();
  });
  it('carries no note, reason or content, whatever the detail holds', () => {
    const n = athleteNotice('locked', 'Jordan', { note: 'because of the party', reason: 'x', content: 'secret' });
    expect(JSON.stringify(n)).not.toMatch(/party|secret/);
  });
});

describe('the banner a managed athlete cannot miss', () => {
  it('nothing when neither applies', () => {
    expect(managedBanner(null)).toBeNull();
    expect(managedBanner({ locked: null, quiet: null })).toBeNull();
  });
  it('a lock names who, and wins over quiet hours', () => {
    const b = managedBanner({ locked: { byFirstName: 'Jordan' }, quiet: { end: '07:00', tz: 'America/Toronto' } });
    expect(b).toMatchObject({ tone: 'locked', title: 'Locked by Jordan' });
    expect(b?.line).toContain('You can still look around');
    expect(managedBanner({ locked: { byFirstName: null }, quiet: null })?.title).toBe('Your account is locked');
  });
  it('quiet hours say until when, and whose clock', () => {
    expect(managedBanner({ locked: null, quiet: { end: '07:00', tz: 'America/Toronto' } })).toMatchObject({ tone: 'quiet', title: 'Quiet hours until 7 am (Toronto time)' });
    expect(zoneWord('America/New_York')).toBe('New York time');
    expect(zoneWord('UTC')).toBe('UTC');
  });
});

describe('the line on a managed athlete\'s own live game', () => {
  it('says only what is limited, and nothing when nothing is', async () => {
    const { myLiveLine } = await import('../athlete-notice');
    expect(myLiveLine(null)).toBeNull();
    expect(myLiveLine({ watch: 'everyone', location: 'live' })).toBeNull();
    expect(myLiveLine({ watch: 'fans', location: 'live' })).toBe('Who can watch live: your fans only. Set by your guardian.');
    expect(myLiveLine({ watch: 'everyone', location: 'hidden' })).toBe('The place is never shown. Set by your guardian.');
    expect(myLiveLine({ watch: 'nobody', location: 'after' })).toBe('Who can watch live: nobody, the place is shown after the game. Set by your guardian.');
    expect(myLiveLine({ watch: 'nonsense' })).toBeNull();
  });
});
