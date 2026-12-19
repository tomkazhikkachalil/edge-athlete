import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addedNotification, centreSquare, chatTimeline, groupFaces, mergeNotices, noticeText, renameDetail, NOTICE_KINDS } from '../notices';

// A group chat's notices and its picture (Tom, Dec 18 2026).

const sam = { full_name: 'Sam Lee' };
const alex = { first_name: 'Alex', last_name: 'Roy' };
const ev = (kind: string, over: Record<string, unknown> = {}) => ({ id: `e-${kind}`, kind, actor_id: 'u-sam', target_id: null, detail: null, created_at: '2026-12-18T10:00:00Z', actor: sam, target: null, ...over });

describe('the words of a notice', () => {
  it('each kind, for a member who is neither the actor nor the target', () => {
    expect(noticeText(ev('renamed', { detail: 'Tuesday crew' }), 'u-me')).toBe('Sam Lee named the group "Tuesday crew"');
    expect(noticeText(ev('renamed'), 'u-me')).toBe('Sam Lee changed the group name');
    expect(noticeText(ev('picture_changed'), 'u-me')).toBe('Sam Lee changed the group picture');
    expect(noticeText(ev('picture_removed'), 'u-me')).toBe('Sam Lee removed the group picture');
    expect(noticeText(ev('added', { target_id: 'u-alex', target: alex }), 'u-me')).toBe('Sam Lee added Alex Roy');
    // A removal names the admin who did it.
    expect(noticeText(ev('removed', { target_id: 'u-alex', target: alex }), 'u-me')).toBe('Sam Lee removed Alex Roy');
    expect(noticeText(ev('left'), 'u-me')).toBe('Sam Lee left the group');
  });
  it('"You" for the viewer, "Someone" for an account that is gone, nothing for a kind this build does not know', () => {
    expect(noticeText(ev('renamed', { detail: 'X' }), 'u-sam')).toBe('You named the group "X"');
    expect(noticeText(ev('added', { target_id: 'u-me', target: alex }), 'u-me')).toBe('Sam Lee added you');
    expect(noticeText(ev('added', { actor_id: null, actor: null, target_id: null, target: null }), 'u-me')).toBe('Someone added someone');
    expect(noticeText(ev('pinned'), 'u-me')).toBeNull();
  });
  it('the kinds are the migration\'s CHECK, in its order', () => {
    const sql = readFileSync(join(process.cwd(), 'database/migrations/349_conversation_events.sql'), 'utf8');
    expect(sql).toContain(`CHECK (kind IN (${NOTICE_KINDS.map(k => `'${k}'`).join(', ')}))`);
    // A member reads, only the server writes, and the table is on the live channel.
    expect(sql).toContain('REVOKE ALL ON TABLE public.conversation_events FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT SELECT ON TABLE public.conversation_events TO authenticated;');
    expect(sql).not.toMatch(/GRANT[^;]*(INSERT|UPDATE|DELETE|ALL)[^;]*TO (anon|authenticated)/);
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_events;');
    // A notice is not a message: the functions that count and list messages are not touched.
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION/);
    expect(sql).not.toMatch(/ALTER TABLE public\.messages/);
  });
  it('the bell for a person who is added', () => {
    expect(addedNotification('Sam Lee', 'Tuesday crew')).toEqual({ title: 'Sam Lee added you to Tuesday crew', message: 'Open the chat to say hello' });
    expect(addedNotification(null, ' ').title).toBe('Someone added you to a group chat');
  });
  it('a rename is a notice only when the name really changed', () => {
    expect(renameDetail('Old', 'New')).toBe('New');
    expect(renameDetail('Same', ' Same ')).toBeNull();
    expect(renameDetail('Old', '   ')).toBeNull();
    expect(renameDetail(null, 'First')).toBe('First');
    expect(renameDetail('Old', 42)).toBeNull();
    expect(renameDetail('Old', 'x'.repeat(300))).toHaveLength(200);
  });
});

describe('where a notice sits', () => {
  it('messages and notices are one list by time, oldest first; a notice at the same instant follows the message', () => {
    const m = (id: string, at: string) => ({ id, created_at: at });
    const timeline = chatTimeline([m('m2', '2026-12-18T10:02:00Z'), m('m1', '2026-12-18T10:00:00Z')], [m('n1', '2026-12-18T10:01:00Z'), m('n2', '2026-12-18T10:02:00Z')]);
    expect(timeline.map(t => (t.kind === 'message' ? t.message.id : t.notice.id))).toEqual(['m1', 'n1', 'm2', 'n2']);
    expect(chatTimeline([], [])).toEqual([]);
  });
  it('the same notice twice is one notice', () => {
    const have = [{ id: 'a' }];
    expect(mergeNotices(have, [{ id: 'a' }])).toBe(have);
    expect(mergeNotices(have, [{ id: 'a' }, { id: 'b' }])).toEqual([{ id: 'a' }, { id: 'b' }]);
  });
});

describe('the picture is stored as the centre square', () => {
  it('wide, tall and square', () => {
    expect(centreSquare(4000, 3000)).toEqual({ x: 500, y: 0, size: 3000 });
    expect(centreSquare(300, 901)).toEqual({ x: 0, y: 300, size: 300 });
    expect(centreSquare(512, 512)).toEqual({ x: 0, y: 0, size: 512 });
  });
});

describe('a group with no picture shows its members', () => {
  const member = (id: string, photo: boolean, left = false) => ({ profile_id: id, left_at: left ? '2026-12-01T00:00:00Z' : null, profile: { avatar_url: photo ? `https://x/${id}.jpg` : null } });
  it('up to three, the others before the viewer, a photo before none, never someone who left', () => {
    const members = [member('me', true), member('a', false), member('b', true), member('c', true), member('gone', true, true)];
    expect(groupFaces(members, 'me').map(p => p.profile_id)).toEqual(['b', 'c', 'a']);
    expect(groupFaces([member('me', true), member('a', false)], 'me').map(p => p.profile_id)).toEqual(['a', 'me']);
    expect(groupFaces(null, 'me')).toEqual([]);
  });
});
