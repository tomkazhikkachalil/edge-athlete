import { describe, it, expect } from 'vitest';
import { SHARE_NOTE_MAX, shareNoteDirty, shareNoteOf } from '../share-note';

describe('shareNoteOf (the message that goes with a shared post)', () => {
  it('trims the words; nothing typed sends the post alone', () => {
    expect(shareNoteOf('  look at this  ')).toBe('look at this');
    expect(shareNoteOf('')).toBeNull();
    expect(shareNoteOf('   \n ')).toBeNull();
    expect(shareNoteOf(null)).toBeNull();
    expect(shareNoteOf(undefined)).toBeNull();
  });
  it('caps the length', () => {
    expect(shareNoteOf('a'.repeat(SHARE_NOTE_MAX + 50))).toHaveLength(SHARE_NOTE_MAX);
  });
});

describe('shareNoteDirty (closing asks only when words would be lost)', () => {
  it('nothing typed is never unsent work', () => {
    expect(shareNoteDirty('', null)).toBe(false);
    expect(shareNoteDirty('   ', null)).toBe(false);
  });
  it('words sent to nobody would be lost', () => {
    expect(shareNoteDirty('nice round', null)).toBe(true);
  });
  it('words that went with the last send are not lost; changed words are', () => {
    expect(shareNoteDirty('nice round', 'nice round')).toBe(false);
    expect(shareNoteDirty('nice round ', 'nice round')).toBe(false);
    expect(shareNoteDirty('nice round!', 'nice round')).toBe(true);
  });
});
