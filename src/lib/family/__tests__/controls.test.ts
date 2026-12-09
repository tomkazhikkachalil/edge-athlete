import { describe, expect, it } from 'vitest';
import {
  CONTROL_ROWS,
  FYI_GUARDIAN_TYPES,
  GUARDIAN_LINE,
  PRESETS,
  ageInYears,
  athleteLine,
  auditFieldFor,
  auditFieldLabel,
  auditValueLabel,
  canAsk,
  chatRowFor,
  commentModerationFor,
  controlRowOfAuditField,
  defaultControls,
  guardianGetsChildDigest,
  guardianGetsNotification,
  holdsNewContact,
  isKidAccount,
  levelAllowed,
  levelsFor,
  listsContact,
  nextFreerLevel,
  postNeedsApproval,
  presetLabel,
  presetOf,
  resolveControls,
  sendsHeadsUp,
  suggestedPreset,
} from '../controls';

const today = new Date('2026-12-03T12:00:00Z');

describe('Controls: the defaults are the app before Controls', () => {
  it('nothing saved = every row Together; Comments follows the old setting', () => {
    expect(defaultControls('held')).toEqual({ posts: 'together', comments: 'together', chats_kids: 'together', chats_adults: 'together', notifications: 'together' });
    expect(defaultControls(null).comments).toBe('together');
    expect(defaultControls('instant').comments).toBe('their_own');
    expect(resolveControls(null, 'held')).toEqual(defaultControls('held'));
  });

  it('at the defaults every gate behaves as before', () => {
    const d = defaultControls('held');
    expect(postNeedsApproval(d.posts, true)).toBe(true);
    expect(sendsHeadsUp(d.posts)).toBe(false);
    expect(holdsNewContact(d.chats_kids)).toBe(true);
    expect(holdsNewContact(d.chats_adults)).toBe(true);
    expect(listsContact(d, true)).toBe(true);
    for (const type of ['follow_update', 'safety_alert', 'post_pending_approval']) {
      expect(guardianGetsNotification(d.notifications, type)).toBe(true);
    }
    expect(guardianGetsChildDigest(d.notifications)).toBe(true);
  });
});

describe('Controls: saved levels', () => {
  it('a saved row wins; junk and a level the row does not allow are ignored', () => {
    const c = resolveControls({ posts: 'heads_up', chats_kids: 'nope', chats_adults: 'their_own', notifications: 'their_own' }, 'held');
    expect(c).toEqual({ posts: 'heads_up', comments: 'together', chats_kids: 'together', chats_adults: 'together', notifications: 'their_own' });
  });

  it('comments: the old column decides held or not; the saved level only picks heads up or silent', () => {
    expect(resolveControls({ comments: 'their_own' }, 'held').comments).toBe('together');
    expect(resolveControls({ comments: 'heads_up' }, 'instant').comments).toBe('heads_up');
    expect(resolveControls({ comments: 'together' }, 'instant').comments).toBe('their_own');
    expect(commentModerationFor('together')).toBe('held');
    expect(commentModerationFor('heads_up')).toBe('instant');
    expect(commentModerationFor('their_own')).toBe('instant');
  });

  it('chats with adults stops at Heads up', () => {
    expect(levelAllowed('chats_adults', 'their_own')).toBe(false);
    expect(levelsFor('chats_adults')).toEqual(['together', 'heads_up']);
    expect(levelsFor('posts')).toEqual(['together', 'heads_up', 'their_own']);
  });
});

describe('Controls: what a level does', () => {
  it('posts: held at Together, and always until consent is approved', () => {
    expect(postNeedsApproval('together', true)).toBe(true);
    expect(postNeedsApproval('heads_up', true)).toBe(false);
    expect(postNeedsApproval('their_own', true)).toBe(false);
    expect(postNeedsApproval('heads_up', false)).toBe(true);
    expect(postNeedsApproval('their_own', false)).toBe(true);
  });

  it('a heads-up is sent at Heads up only', () => {
    expect([sendsHeadsUp('together'), sendsHeadsUp('heads_up'), sendsHeadsUp('their_own')]).toEqual([false, true, false]);
  });

  it('a new contact is held at Together only; kids leave the list at Their own', () => {
    expect([holdsNewContact('together'), holdsNewContact('heads_up'), holdsNewContact('their_own')]).toEqual([true, false, false]);
    const c = { ...defaultControls('held'), chats_kids: 'their_own' as const };
    expect(listsContact(c, true)).toBe(false);
    expect(listsContact(c, false)).toBe(true);
    expect(listsContact({ ...c, chats_kids: 'heads_up' }, true)).toBe(true);
  });

  it('notifications: FYI only at Together; safety and decisions always; digest copy until Their own', () => {
    for (const type of FYI_GUARDIAN_TYPES) {
      expect(guardianGetsNotification('together', type)).toBe(true);
      expect(guardianGetsNotification('heads_up', type)).toBe(false);
      expect(guardianGetsNotification('their_own', type)).toBe(false);
    }
    for (const type of ['safety_alert', 'post_pending_approval', 'comment_pending_approval', 'follow_request_guardian', 'consent_result', 'transfer_update', 'roster_invite', 'calendar_alert', 'post_heads_up', 'control_ask', 'moderation_notice', 'ticket_update']) {
      expect(guardianGetsNotification('their_own', type)).toBe(true);
    }
    expect([guardianGetsChildDigest('together'), guardianGetsChildDigest('heads_up'), guardianGetsChildDigest('their_own')]).toEqual([true, true, false]);
  });
});

describe('Controls: Quick set', () => {
  it('the three presets are the design’s (adults chats adjusted to the cap)', () => {
    expect(PRESETS.close).toEqual({ controls: defaultControls('held'), visibility: 'private', messaging_permission: 'nobody' });
    expect(PRESETS.growing.controls).toEqual({ posts: 'heads_up', comments: 'heads_up', chats_kids: 'heads_up', chats_adults: 'together', notifications: 'heads_up' });
    expect(PRESETS.ready.controls).toEqual({ posts: 'their_own', comments: 'their_own', chats_kids: 'their_own', chats_adults: 'heads_up', notifications: 'their_own' });
    expect(PRESETS.ready.visibility).toBe('public');
    for (const p of Object.values(PRESETS)) for (const row of CONTROL_ROWS) expect(levelAllowed(row, p.controls[row])).toBe(true);
  });

  it('presetOf names the preset or says Custom', () => {
    expect(presetOf(PRESETS.close.controls, 'private', 'nobody')).toBe('close');
    expect(presetOf(PRESETS.growing.controls, 'private', 'mutual_fans')).toBe('growing');
    expect(presetOf(PRESETS.ready.controls, 'public', 'fans_only')).toBe('ready');
    expect(presetOf(PRESETS.ready.controls, 'private', 'fans_only')).toBeNull();
    expect(presetOf({ ...PRESETS.close.controls, posts: 'heads_up' }, 'private', 'nobody')).toBeNull();
    expect(presetLabel(null)).toBe('Custom');
    expect(presetLabel('growing')).toBe('Growing');
  });

  it('the suggestion follows age', () => {
    expect([suggestedPreset(8), suggestedPreset(12), suggestedPreset(13), suggestedPreset(15), suggestedPreset(16), suggestedPreset(17)]).toEqual(['close', 'close', 'growing', 'growing', 'ready', 'ready']);
    expect(suggestedPreset(null)).toBe('close');
  });
});

describe('Controls: kid or adult (Tom: under 16)', () => {
  it('age in whole years, birthday-aware', () => {
    expect(ageInYears('2010-12-03', today)).toBe(16);
    expect(ageInYears('2010-12-04', today)).toBe(15);
    expect(ageInYears(null, today)).toBeNull();
    expect(ageInYears('not a date', today)).toBeNull();
    expect(ageInYears('2030-01-01', today)).toBeNull();
  });

  it('a kid is a MANAGED athlete account under 16 with a birth date; everyone else is an adult', () => {
    expect(isKidAccount('athlete', '2012-06-01', today, 'supervised')).toBe(true);
    expect(isKidAccount('athlete', '2010-12-04', today, 'supervised')).toBe(true);
    expect(isKidAccount('athlete', '2010-12-03', today, 'supervised')).toBe(false);
    expect(isKidAccount('athlete', null, today, 'supervised')).toBe(false);
    expect(isKidAccount('scout', '2012-06-01', today, 'supervised')).toBe(false);
    expect(isKidAccount('parent', '2012-06-01', today, 'supervised')).toBe(false);
    expect(isKidAccount(null, '2012-06-01', today, 'supervised')).toBe(false);
    // A birth date anyone can type proves nothing (Tom, Dec 8 2026).
    expect(isKidAccount('athlete', '2012-06-01', today, 'self')).toBe(false);
    expect(isKidAccount('athlete', '2012-06-01', today, null)).toBe(false);
    expect(isKidAccount('athlete', '2012-06-01', today, undefined)).toBe(false);
    expect(chatRowFor(true)).toBe('chats_kids');
    expect(chatRowFor(false)).toBe('chats_adults');
  });
});

describe('Controls: Ask and words', () => {
  it('Ask is one step freer, never past what the row allows', () => {
    expect(nextFreerLevel('posts', 'together')).toBe('heads_up');
    expect(nextFreerLevel('posts', 'heads_up')).toBe('their_own');
    expect(nextFreerLevel('posts', 'their_own')).toBeNull();
    expect(nextFreerLevel('chats_adults', 'together')).toBe('heads_up');
    expect(nextFreerLevel('chats_adults', 'heads_up')).toBeNull();
    expect(canAsk('chats_adults', 'heads_up')).toBe(false);
    expect(canAsk('comments', 'together')).toBe(true);
  });

  it('every row and level has a line on both sides', () => {
    for (const row of CONTROL_ROWS) {
      for (const level of levelsFor(row)) {
        expect(GUARDIAN_LINE[row][level].length).toBeGreaterThan(0);
        expect(athleteLine(row, level, 'Jordan').length).toBeGreaterThan(0);
      }
    }
    expect(athleteLine('chats_kids', 'heads_up', 'Jordan')).toBe('Jordan sees who, never what');
  });

  it('the safety feed names a Controls change', () => {
    expect(auditFieldFor('chats_adults')).toBe('control_chats_adults');
    expect(controlRowOfAuditField('control_chats_adults')).toBe('chats_adults');
    expect(controlRowOfAuditField('visibility')).toBeNull();
    expect(auditFieldLabel('control_chats_adults')).toBe('chats with adults');
    expect(auditFieldLabel('visibility')).toBeNull();
    expect(auditValueLabel('control_posts', 'heads_up')).toBe('Heads up');
    expect(auditValueLabel('visibility', 'public')).toBeNull();
  });
});

describe('a managed athlete edits a published post (334)', () => {
  it('only the athlete\'s own change to what people read goes back for review', async () => {
    const { editGoesBackForReview } = await import('../controls');
    const base = { status: 'published', editorIsAthlete: true, athleteManaged: true, contentChanged: true };
    expect(editGoesBackForReview(base)).toBe(true);
    expect(editGoesBackForReview({ ...base, contentChanged: false })).toBe(false);
    expect(editGoesBackForReview({ ...base, editorIsAthlete: false })).toBe(false);
    expect(editGoesBackForReview({ ...base, athleteManaged: false })).toBe(false);
    for (const status of ['pending_approval', 'changes_requested', 'draft', 'rejected', null]) expect(editGoesBackForReview({ ...base, status })).toBe(false);
  });
});
