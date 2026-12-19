import { describe, expect, it } from 'vitest';
import { dropPending, markFailed, markSending, mergeMessage, messageFromEvent, pendingTextMessage, sendBodyOf } from '../pending';

// Chat speed (Dec 18 2026): the sender's bubble before the answer, one
// message per id whatever arrives first, a failed send kept with Retry, and
// a plain incoming message drawn from the live event.

const me = { id: 'u1', full_name: 'Me' };
const sam = { id: 'u2', full_name: 'Sam' };
const pending = (id: string, now: string, parentId: string | null = null) => pendingTextMessage({ id, conversationId: 'c1', sender: me, content: `text ${id}`, parentId, now });
const stored = (id: string, at: string, senderId = 'u1') => ({ id, conversation_id: 'c1', sender_id: senderId, type: 'text', content: `text ${id}`, media_url: null, shared_post_id: null, shared_profile_id: null, parent_message_id: null, created_at: at });

describe('a message the sender sees at once', () => {
  it('the pending bubble is the sender\'s own text message, marked sending; its body carries the SAME id on every send', () => {
    const p = pending('m1', '2026-12-18T10:00:00.000Z', 'parent');
    expect(p).toMatchObject({ id: 'm1', conversation_id: 'c1', sender_id: 'u1', type: 'text', content: 'text m1', parent_message_id: 'parent', pending: 'sending', sender: me });
    expect(sendBodyOf(p)).toEqual({ id: 'm1', type: 'text', content: 'text m1', parent_message_id: 'parent' });
    expect(sendBodyOf(pending('m2', 'x'))).toEqual({ id: 'm2', type: 'text', content: 'text m2' });
    expect(sendBodyOf(markFailed([p], 'm1')[0])).toEqual(sendBodyOf(p));
  });
  it('one id is one message: answer then event, event then answer, twice over', () => {
    const p = pending('m1', '2026-12-18T10:00:00.000Z');
    const s = stored('m1', '2026-12-18T10:00:00.400Z');
    type Row = ReturnType<typeof stored> & { pending?: 'sending' | 'failed' };
    let list = mergeMessage([] as Row[], p as Row);
    expect(list).toHaveLength(1);
    list = mergeMessage(list, s);
    expect(list).toEqual([{ ...s, reply_to: undefined }]);
    // The live event after the answer, and a second answer (a Retry that was already stored): nothing changes.
    expect(mergeMessage(list, s)).toBe(list);
    // A late pending copy never takes a stored message back to "sending".
    expect(mergeMessage(list, p as Row)).toBe(list);
  });
  it('the stored copy keeps the reply preview the sender\'s screen built; a stored copy\'s own preview wins', () => {
    const p = { ...pending('m1', '2026-12-18T10:00:00.000Z', 'p0'), reply_to: { id: 'p0', local: true } };
    const s = { ...stored('m1', '2026-12-18T10:00:00.400Z'), parent_message_id: 'p0' };
    expect(mergeMessage([p] as never[], s as never)[0]).toMatchObject({ reply_to: { id: 'p0', local: true } });
    expect(mergeMessage([p] as never[], { ...s, reply_to: { id: 'p0', server: true } } as never)[0]).toMatchObject({ reply_to: { id: 'p0', server: true } });
  });
  it('sends overlap: three pending messages keep newest first, and each resolves on its own', () => {
    type Row = ReturnType<typeof stored> & { pending?: 'sending' | 'failed' };
    let list: Row[] = [];
    for (const [id, at] of [['a', '10:00:00.000'], ['b', '10:00:00.200'], ['c', '10:00:00.400']]) list = mergeMessage(list, pending(id, `2026-12-18T${at}Z`) as Row);
    expect(list.map(m => m.id)).toEqual(['c', 'b', 'a']);
    list = mergeMessage(list, stored('b', '2026-12-18T10:00:00.900Z'));
    list = markFailed(list, 'a');
    expect(list.map(m => [m.id, m.pending])).toEqual([['b', undefined], ['c', 'sending'], ['a', 'failed']]);
  });
  it('a failed send stays with its words; Retry is the same bubble sending again; Remove drops only a pending one', () => {
    const p = pending('m1', '2026-12-18T10:00:00.000Z');
    const failed = markFailed([p], 'm1');
    expect(failed[0]).toMatchObject({ id: 'm1', content: 'text m1', pending: 'failed' });
    expect(markSending(failed, 'm1')[0].pending).toBe('sending');
    expect(dropPending(failed, 'm1')).toEqual([]);
    // The live event beat the error: the message is stored, so "failed" and "remove" leave it alone.
    const s = [stored('m1', '2026-12-18T10:00:00.400Z')] as Array<ReturnType<typeof stored> & { pending?: 'sending' | 'failed' }>;
    expect(markFailed(s, 'm1')).toEqual(s);
    expect(dropPending(s, 'm1')).toEqual(s);
  });
});

describe('a message that arrives without a refetch', () => {
  it('a plain text row from a member the chat holds is drawn from the event', () => {
    const got = messageFromEvent(stored('m9', '2026-12-18T10:01:00Z', 'u2'), [me, sam]);
    expect(got).toMatchObject({ id: 'm9', sender: sam, reactions: [], reply_to: null });
  });
  it('anything that needs the server asks it: media, a shared post or profile, a reply, another type, an unknown sender', () => {
    const row = stored('m9', '2026-12-18T10:01:00Z', 'u2');
    expect(messageFromEvent({ ...row, media_url: 'x' }, [me, sam])).toBeNull();
    expect(messageFromEvent({ ...row, shared_post_id: 'p' }, [me, sam])).toBeNull();
    expect(messageFromEvent({ ...row, shared_profile_id: 'p' }, [me, sam])).toBeNull();
    expect(messageFromEvent({ ...row, parent_message_id: 'p' }, [me, sam])).toBeNull();
    expect(messageFromEvent({ ...row, type: 'image' }, [me, sam])).toBeNull();
    expect(messageFromEvent({ ...row, type: 'gif_reaction' }, [me, sam])).toBeNull();
    expect(messageFromEvent(row, [me])).toBeNull();
  });
});
