import { describe, expect, it } from 'vitest';
import { firstGroupRefusal, groupMemberRefusal, type GroupAdder, type GroupCandidate } from '../messages/group-gates';

const adult: GroupAdder = { supervised: false, permission: 'everyone' };
const open: GroupCandidate = {
  departed: false,
  permission: 'everyone',
  adderFollowsThem: false,
  theyFollowAdder: false,
  blockedWithAdder: false,
  supervised: false,
  adderIsGuardian: false,
  contactStatus: null,
  blockedWithSupervisedMember: false,
};
const child: GroupCandidate = { ...open, supervised: true };

describe('who may be put into a group', () => {
  it('an ordinary account that accepts everyone may be added', () => {
    expect(groupMemberRefusal(adult, open)).toBeNull();
  });

  it('a block either way refuses, before anything else', () => {
    expect(groupMemberRefusal(adult, { ...open, blockedWithAdder: true, departed: true })).toBe('blocked');
  });

  it('a departed account refuses', () => {
    expect(groupMemberRefusal(adult, { ...open, departed: true })).toBe('departed');
  });

  it("the person's own messaging setting is the DM rule", () => {
    expect(groupMemberRefusal(adult, { ...open, permission: 'nobody' })).toBe('not_accepting');
    expect(groupMemberRefusal(adult, { ...open, permission: 'fans_only' })).toBe('not_accepting');
    expect(groupMemberRefusal(adult, { ...open, permission: 'fans_only', adderFollowsThem: true })).toBeNull();
    expect(groupMemberRefusal(adult, { ...open, permission: 'mutual_fans', adderFollowsThem: true })).toBe('not_accepting');
    expect(groupMemberRefusal(adult, { ...open, permission: 'mutual_fans', adderFollowsThem: true, theyFollowAdder: true })).toBeNull();
  });

  it("a supervised adder's setting is symmetric", () => {
    expect(groupMemberRefusal({ supervised: true, permission: 'nobody' }, open)).toBe('guardian_setting');
    expect(groupMemberRefusal({ supervised: true, permission: 'fans_only' }, open)).toBe('guardian_setting');
    expect(groupMemberRefusal({ supervised: true, permission: 'fans_only' }, { ...open, theyFollowAdder: true })).toBeNull();
    expect(groupMemberRefusal({ supervised: true, permission: 'everyone' }, open)).toBeNull();
  });

  it('a supervised child cannot be added by someone unknown to them', () => {
    expect(groupMemberRefusal(adult, child)).toBe('needs_guardian_ok');
    expect(groupMemberRefusal(adult, { ...child, contactStatus: 'denied' })).toBe('needs_guardian_ok');
  });

  it('a supervised child may be added by an approved contact, a follow either way, or their guardian', () => {
    expect(groupMemberRefusal(adult, { ...child, contactStatus: 'approved' })).toBeNull();
    expect(groupMemberRefusal(adult, { ...child, adderFollowsThem: true })).toBeNull();
    expect(groupMemberRefusal(adult, { ...child, theyFollowAdder: true })).toBeNull();
    expect(groupMemberRefusal(adult, { ...child, adderIsGuardian: true })).toBeNull();
  });

  it("a guardian is still bound by the child's Nobody setting, as in a direct message", () => {
    expect(groupMemberRefusal(adult, { ...child, adderIsGuardian: true, permission: 'nobody' })).toBe('not_accepting');
  });

  it('nobody blocked with a supervised child already in the group may be added', () => {
    expect(groupMemberRefusal(adult, { ...open, blockedWithSupervisedMember: true })).toBe('blocked_by_member');
  });

  it('the first refusal names who it was about; none means all may join', () => {
    const a = { ...open, id: 'a' };
    const b = { ...child, id: 'b' };
    expect(firstGroupRefusal(adult, [a, b])).toEqual({ refusal: 'needs_guardian_ok', candidate: b });
    expect(firstGroupRefusal(adult, [a])).toBeNull();
    expect(firstGroupRefusal(adult, [])).toBeNull();
  });
});
