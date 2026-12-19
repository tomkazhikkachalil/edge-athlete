import { describe, it, expect } from 'vitest';
import { shareOutcome, shareSendLabel, toggleShareTarget } from '../share-targets';

describe('toggleShareTarget (a tap chooses, a second tap takes it back)', () => {
  it('adds in the order chosen and removes on the second tap', () => {
    const none = new Set<string>();
    expect(toggleShareTarget([], 'a', none)).toEqual(['a']);
    expect(toggleShareTarget(['a'], 'b', none)).toEqual(['a', 'b']);
    expect(toggleShareTarget(['a', 'b'], 'a', none)).toEqual(['b']);
  });
  it('a conversation already sent to is not chosen again', () => {
    expect(toggleShareTarget(['b'], 'a', new Set(['a']))).toEqual(['b']);
  });
  it('never changes the list it was given', () => {
    const list = ['a'];
    toggleShareTarget(list, 'b', new Set());
    expect(list).toEqual(['a']);
  });
});

describe('shareSendLabel', () => {
  it('says how many once there are several', () => {
    expect(shareSendLabel(0, false)).toBe('Send');
    expect(shareSendLabel(1, false)).toBe('Send');
    expect(shareSendLabel(3, false)).toBe('Send to 3');
    expect(shareSendLabel(3, true)).toBe('Sending…');
  });
});

describe('shareOutcome', () => {
  it('nothing before a send', () => {
    expect(shareOutcome(0, 0)).toBeNull();
  });
  it('counts what went and what did not', () => {
    expect(shareOutcome(1, 0)).toBe('Sent to 1 chat.');
    expect(shareOutcome(3, 0)).toBe('Sent to 3 chats.');
    expect(shareOutcome(0, 2)).toBe('That did not send. Try again.');
    expect(shareOutcome(2, 1)).toBe('Sent to 2 chats. 1 did not send: try again.');
  });
});
