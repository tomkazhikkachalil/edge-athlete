import { describe, it, expect } from 'vitest';
import {
  abilitiesOf, activityLine, cleanLabel, loosenedRows, managerCan, managerGetsNotice, needsAgreement, parseAbilities, roleWord, seesQueueKind,
  GUARDIAN_CAP, HELPER_CAP,
} from '../managers';
import { FYI_GUARDIAN_TYPES } from '../controls';

const guardian = { role: 'guardian' };
const viewOnly = { role: 'viewer' };
const gran = { role: 'viewer', can_schedule: true, label: 'Grandparent' };
const aunt = { role: 'viewer', can_approvals: true, can_chats: true };

describe('co-managers: abilities', () => {
  it('two guardians and four helpers', () => {
    expect([GUARDIAN_CAP, HELPER_CAP]).toEqual([2, 4]);
  });
  it('a guardian has every ability; a helper only what was switched on', () => {
    expect(managerCan(guardian, 'chats', true)).toBe(true);
    expect(managerCan(gran, 'schedule', true)).toBe(true);
    expect(managerCan(gran, 'approvals', true)).toBe(false);
    expect(managerCan(aunt, 'chats', true)).toBe(true);
    expect(managerCan(viewOnly, 'schedule', true)).toBe(false);
  });
  it('nobody else, and nothing once the athlete runs their own account', () => {
    expect(managerCan(null, 'schedule', true)).toBe(false);
    expect(managerCan({ role: 'supervised', can_schedule: true }, 'schedule', true)).toBe(false);
    expect(managerCan({ role: 'owner', can_schedule: true }, 'schedule', true)).toBe(false);
    expect(managerCan(gran, 'schedule', false)).toBe(false);
  });
  it('reads abilities and labels from a request safely', () => {
    expect(parseAbilities(['chats', 'controls', 'schedule', 7])).toEqual(['schedule', 'chats']);
    expect(parseAbilities('chats')).toEqual([]);
    expect(cleanLabel('  Grand\n parent  ')).toBe('Grand parent');
    expect(cleanLabel('x'.repeat(50))).toHaveLength(30);
    expect(cleanLabel('   ')).toBeNull();
    expect(abilitiesOf(aunt)).toEqual(['approvals', 'chats']);
    expect([roleWord(guardian), roleWord(gran), roleWord(aunt), roleWord(viewOnly)]).toEqual(['Guardian', 'Grandparent', 'Helper', 'View only']);
  });
});

describe('co-managers: how guardians decide', () => {
  const before = { posts: 'together', comments: 'heads_up', chats_kids: 'their_own' };
  it('only a move toward Their own is loosening', () => {
    expect(loosenedRows(before, { posts: 'heads_up', comments: 'together', chats_kids: 'their_own' })).toEqual(['posts']);
    expect(loosenedRows(before, { posts: 'together', comments: 'together', chats_kids: 'heads_up' })).toEqual([]);
  });
  it('agreement needs the switch, a second guardian and a loosening', () => {
    expect(needsAgreement({ switchOn: true, guardianCount: 2, loosened: 1 })).toBe(true);
    expect(needsAgreement({ switchOn: false, guardianCount: 2, loosened: 1 })).toBe(false);
    expect(needsAgreement({ switchOn: true, guardianCount: 1, loosened: 1 })).toBe(false);
    expect(needsAgreement({ switchOn: true, guardianCount: 2, loosened: 0 })).toBe(false);
  });
});

describe('co-managers: who is told, who sees what', () => {
  const gets = (row: Parameters<typeof managerGetsNotice>[0], type: string) => managerGetsNotice(row, type, true, FYI_GUARDIAN_TYPES);
  it('a guardian: all, without the FYI kinds, or only what always arrives', () => {
    expect(gets(guardian, 'tag_alert')).toBe(true);
    expect(gets({ role: 'guardian', alerts: 'safety' }, 'tag_alert')).toBe(false);
    expect(gets({ role: 'guardian', alerts: 'safety' }, 'post_pending_approval')).toBe(true);
    expect(gets({ role: 'guardian', alerts: 'digest' }, 'post_pending_approval')).toBe(false);
    expect(gets({ role: 'guardian', alerts: 'digest' }, 'safety_alert')).toBe(true);
    expect(gets({ role: 'guardian', alerts: 'digest' }, 'control_agreement_request')).toBe(true);
  });
  it('a helper: only the requests their abilities answer, never a safety alert', () => {
    expect(gets(aunt, 'post_pending_approval')).toBe(true);
    expect(gets(aunt, 'cochat_request')).toBe(true);
    expect(gets(aunt, 'calendar_alert')).toBe(false);
    expect(gets(gran, 'calendar_alert')).toBe(true);
    expect(gets(aunt, 'safety_alert')).toBe(false);
    expect(gets({ ...aunt, alerts: 'digest' }, 'post_pending_approval')).toBe(false);
    expect(gets(viewOnly, 'post_pending_approval')).toBe(false);
    expect(managerGetsNotice(aunt, 'post_pending_approval', false, FYI_GUARDIAN_TYPES)).toBe(false);
  });
  it('the queue: a guardian sees every kind, a helper the kinds they can answer', () => {
    expect(seesQueueKind(guardian, 'consent_gap', true)).toBe(true);
    expect(seesQueueKind(aunt, 'approve_post', true)).toBe(true);
    expect(seesQueueKind(aunt, 'cochat_request', true)).toBe(true);
    expect(seesQueueKind(aunt, 'calendar_invite', true)).toBe(false);
    expect(seesQueueKind(gran, 'calendar_invite', true)).toBe(true);
    expect(seesQueueKind(gran, 'risk_signal', true)).toBe(false);
    expect(seesQueueKind(gran, 'roster_invite', true)).toBe(false); // joining a club stays a guardian's yes
    expect(seesQueueKind(aunt, 'photo_consent', true)).toBe(false);
    expect(seesQueueKind(aunt, 'control_ask', true)).toBe(false); // allowing an Ask changes Controls: guardians only
    expect(seesQueueKind(viewOnly, 'approve_post', true)).toBe(false);
  });
  it('Recent reads as a sentence', () => {
    expect(activityLine('post_approved', 'Jordan', 'Maya')).toBe('Jordan approved a post');
    expect(activityLine('abilities_changed', 'Jordan', 'Maya', { name: 'Gran' })).toBe('Jordan changed what Gran can do');
    expect(activityLine('decide_switch', 'Jordan', 'Maya', { on: true })).toMatch(/turned on/);
    expect(activityLine('new_kind', 'Jordan', 'Maya')).toBe('Jordan made a change');
  });
});

describe('"both must agree" has no way around it (Dec 8 2026)', () => {
  it('an action other than Controls waits only with the switch on and a second guardian', async () => {
    const { actionNeedsAgreement } = await import('../managers');
    expect(actionNeedsAgreement({ switchOn: true, guardianCount: 2 })).toBe(true);
    expect(actionNeedsAgreement({ switchOn: true, guardianCount: 1 })).toBe(false);
    expect(actionNeedsAgreement({ switchOn: false, guardianCount: 3 })).toBe(false);
  });
  it('every kind of request has its own words; the two older kinds read as before', async () => {
    const { agreementWords } = await import('../managers');
    expect(agreementWords({ unlock: true }, 'Alex', 'Maya').ask).toBe("Alex wants to unlock Maya's account");
    expect(agreementWords({ rows: { posts: 'their_own' } }, 'Alex', 'Maya').ask).toBe('Alex wants to give Maya more freedom');
    expect(agreementWords({ rows: {} }, 'Alex', 'Maya').mineWaiting).toBe('Your change to Controls is waiting for the other guardian to agree.');
    expect(agreementWords({ switchOff: true }, 'Alex', 'Maya').ask).toBe('Alex wants to turn off "both must agree" for Maya');
    expect(agreementWords({ clubVerified: 'pre_approved' }, 'Alex', 'Maya').ask).toBe('Alex wants to pre-approve club coaches for Maya');
    expect(agreementWords({ quietOff: true }, 'Alex', 'Maya').agreed).toBe("Maya's quiet hours are off");
    expect(agreementWords({ removeGuardian: 'x', removeName: 'Jordan' }, 'Alex', 'Maya').ask).toBe("Alex wants to remove Jordan as Maya's guardian");
    expect(agreementWords({ removeGuardian: 'x', removeName: 'Jordan' }, 'Alex', 'Maya', true).ask).toBe("Alex wants to remove you as Maya's guardian");
    for (const change of [{ unlock: true }, { switchOff: true }, { clubVerified: 'pre_approved' as const }, { quietOff: true }, { removeGuardian: 'x' }, {}]) {
      expect(agreementWords(change, 'Alex', 'Maya').detail).toContain('Nothing changes until you agree.');
    }
  });
});

describe('helper seats and invites (leftovers, Dec 8 2026)', () => {
  it('the cap follows the build, and the seats in the order granted decide a tie', async () => {
    const { helperCapFor, helperSeatKept, inviteSenderStillGuardian } = await import('../managers');
    expect(helperCapFor(true)).toBe(4);
    expect(helperCapFor(false)).toBe(2);
    expect(helperSeatKept(['a', 'b', 'c', 'd'], 'd', 4)).toBe(true);
    expect(helperSeatKept(['a', 'b', 'c', 'd', 'e'], 'e', 4)).toBe(false);
    expect(helperSeatKept(['a', 'b', 'c', 'd', 'e'], 'd', 4)).toBe(true);
    expect(helperSeatKept(['a'], 'z', 4)).toBe(false);
    // An invite dies with its sender's seat; one with no sender on record is as before.
    expect(inviteSenderStillGuardian('g1', ['g1', 'g2'])).toBe(true);
    expect(inviteSenderStillGuardian('gone', ['g1'])).toBe(false);
    expect(inviteSenderStillGuardian(null, [])).toBe(true);
  });
});
