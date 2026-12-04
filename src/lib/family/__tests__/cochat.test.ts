import { describe, it, expect } from 'vitest';
import { oneToOneNeedsCoChat, groupNeedsSeat, sendRefusal, coChatHeader, coChatBanner, bubbleRole, requestLine } from '../cochat';

const base = { enabled: true, athleteSupervised: true, adultsTogether: true, contactIsKid: false, contactIsGuardian: false, followEitherDirection: false };

describe('co-chat: when a one-to-one must have a guardian', () => {
  it('an adult and a managed athlete at Together', () => {
    expect(oneToOneNeedsCoChat(base)).toBe(true);
  });
  it('never with the redesign off, a self-managed athlete, or a level other than a saved Together', () => {
    expect(oneToOneNeedsCoChat({ ...base, enabled: false })).toBe(false);
    expect(oneToOneNeedsCoChat({ ...base, athleteSupervised: false })).toBe(false);
    expect(oneToOneNeedsCoChat({ ...base, adultsTogether: false })).toBe(false);
  });
  it('a kid, the guardian, and a followed adult keep a private chat', () => {
    expect(oneToOneNeedsCoChat({ ...base, contactIsKid: true })).toBe(false);
    expect(oneToOneNeedsCoChat({ ...base, contactIsGuardian: true })).toBe(false);
    expect(oneToOneNeedsCoChat({ ...base, followEitherDirection: true })).toBe(false);
  });
});

describe('co-chat: a group with an adult in it', () => {
  const g = { enabled: true, athleteSupervised: true, adultsTogether: true, guardianSeated: false };
  it('needs a seat when any member is an adult who is not their guardian', () => {
    expect(groupNeedsSeat({ ...g, others: [{ isKid: true, isGuardian: false }, { isKid: false, isGuardian: false }] })).toBe(true);
  });
  it('kids only, or only their own guardian: no seat', () => {
    expect(groupNeedsSeat({ ...g, others: [{ isKid: true, isGuardian: false }] })).toBe(false);
    expect(groupNeedsSeat({ ...g, others: [{ isKid: false, isGuardian: true }] })).toBe(false);
  });
  it('a seated guardian, a level that is not Together, the redesign off: no hold', () => {
    const others = [{ isKid: false, isGuardian: false }];
    expect(groupNeedsSeat({ ...g, others, guardianSeated: true })).toBe(false);
    expect(groupNeedsSeat({ ...g, others, adultsTogether: false })).toBe(false);
    expect(groupNeedsSeat({ ...g, others, enabled: false })).toBe(false);
  });
});

describe('co-chat: sending, the header, the banner', () => {
  const chat = { cochat_for: 'maya', paused_at: null, closed_at: null };
  const coach = { profile_id: 'coach', profile: { first_name: 'Sam', full_name: 'Coach Daniels' } };
  const maya = { profile_id: 'maya', profile: { first_name: 'Maya', full_name: 'Maya Lee' } };
  const jordan = { profile_id: 'jordan', seat_for: 'maya', profile: { first_name: 'Jordan', full_name: 'Jordan Lee' } };

  it('closed wins over paused; an open chat sends', () => {
    expect(sendRefusal(chat)).toBeNull();
    expect(sendRefusal({ ...chat, paused_at: 'x' })?.code).toBe('cochat_paused');
    expect(sendRefusal({ ...chat, paused_at: 'x', closed_at: 'y' })?.code).toBe('cochat_closed');
    expect(sendRefusal({})).toBeNull();
  });

  it('the header is the adult, and who is with them', () => {
    expect(coChatHeader(chat, [coach, maya, jordan], 'jordan')).toEqual({ title: 'Coach Daniels', subtitle: 'With Maya and you' });
    expect(coChatHeader(chat, [coach, maya, jordan], 'maya')).toEqual({ title: 'Coach Daniels', subtitle: 'With Jordan and you' });
    expect(coChatHeader(chat, [coach, maya, jordan], 'coach')).toEqual({ title: 'Maya Lee', subtitle: 'With Jordan' });
    expect(coChatHeader({}, [coach, maya], 'maya')).toBeNull();
  });

  it('the banner says who is in the room, to each of them', () => {
    expect(coChatBanner(chat, [coach, maya, jordan], 'jordan')).toEqual({ tone: 'ok', text: 'Adults only reach Maya with you in the chat' });
    expect(coChatBanner(chat, [coach, maya, jordan], 'coach')?.text).toBe('A parent is in this chat with Maya');
    expect(coChatBanner(chat, [coach, maya, jordan], 'maya')?.text).toBe('Jordan is in this chat with you');
    expect(coChatBanner(chat, [coach, maya], 'coach')?.tone).toBe('wait');
    expect(coChatBanner({ ...chat, paused_at: 'x' }, [coach, maya, jordan], 'coach')?.text).toBe('Paused until a parent joins.');
    expect(coChatBanner({ ...chat, closed_at: 'x' }, [coach, maya], 'maya')?.text).toMatch(/ended when you took over/);
  });

  it('an ordinary group says when parents are present; a plain chat says nothing', () => {
    expect(coChatBanner({}, [coach, maya, jordan], 'coach')?.text).toBe('Parents are in this chat');
    expect(coChatBanner({}, [coach, maya, jordan], 'jordan')?.text).toMatch(/whole group/);
    expect(coChatBanner({}, [coach, maya], 'maya')).toBeNull();
  });

  it('bubble roles and the request card', () => {
    expect(bubbleRole(jordan)).toBe('Guardian');
    expect(bubbleRole(coach, { isCoach: true })).toBe('Coach');
    expect(bubbleRole(maya)).toBeNull();
    expect(requestLine({ athleteFirstName: 'Maya', group: false, title: 'Coach Daniels' }).title).toBe('Coach Daniels and Maya want to chat');
    expect(requestLine({ athleteFirstName: 'Maya', group: true, title: 'U14 Blue' }).detail).toMatch(/whole group/);
  });
});
