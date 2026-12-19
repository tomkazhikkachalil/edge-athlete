import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Scale round 2 leftovers (Nov 7 2026): `POST /api/messages/[id]/messages`
// made 14 database trips in 13 sequential stages for a plain text message —
// the sender's profile read twice, the participants three times, the
// conversation twice, a redundant limiter call. Now ONE pass reads the sender's
// profile and the conversation's active members (each with their profile and
// the conversation — type, name, frozen_at — embedded), and every rule reads
// those rows: 8 trips in 7 stages. The refusals keep their order and copy.
const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/messages/[conversationId]/messages/route.ts'), 'utf8');

describe('POST /api/messages/[id]/messages: one pass over the rows every rule reads', () => {
  it('the sender profile and the members (with conversation + profile embedded) are read together, once', () => {
    expect(route).toMatch(/const \[\{ data: senderProfile \}, \{ data: memberRows \}\] = await Promise\.all\(\[/);
    expect(route).toContain("conversation:conversations!inner (type, name, frozen_at, cochat_for, paused_at, closed_at), profile:profiles (id, handle, supervision_state, messaging_permission)");
    expect(route).toContain(".select('supervision_state, messaging_permission, first_name, last_name, full_name')");
    expect(route.match(/\.from\('profiles'\)/g)?.length).toBe(1);
    expect(route.match(/\.from\('conversation_participants'\)/g)?.length).toBe(1);
    expect(route).not.toContain(".from('conversations')");
    expect(route).not.toContain('conversationFrozen');
    expect(route).not.toContain('enforceRateLimit(');
  });
  it('the frozen rule, the participant guard and the fan-out read the embedded rows', () => {
    expect(route).toContain('if (conversation?.frozen_at) {');
    expect(route).toContain('const me = members.find(m => m.profile_id === user.id && !m.held_at) ?? null;');
    expect(route).toContain('const recipients = others.filter(m => m.is_muted === false && !m.held_at && m.profile_id !== quietFor && !heldMembers.has(m.profile_id));');
    expect(route).toContain('const others = members.filter(m => m.profile_id !== user.id);');
  });
  it('the supervised path reads both follow directions in one trip; the refusals keep their copy', () => {
    expect(route).toContain("supabase.from('follows').select('follower_id, following_id').eq('status', 'accepted')");
    expect(route.match(/\.from\('follows'\)/g)?.length).toBe(1);
    for (const copy of [
      "Your guardian's messaging setting doesn't allow this conversation.",
      'Conversation not found',
      'This conversation is paused while a report is reviewed.',
      'Cannot message this user',
      'This user is not accepting messages',
      'This user only accepts messages from their fans',
      'This user only accepts messages from mutual fans',
    ]) expect(route).toContain(copy);
    // Eight reads/writes in the file: profiles, participants, follows, blocks ×2, messages ×2 (parent, insert), notifications.
    // (333) plus message_holds: only written when a managed member's quiet hours hold the message.
    // (Dec 18 2026) plus one more messages read, made ONLY when the sender's id is already stored (a Retry).
    expect(route.match(/\.from\('/g)?.length).toBe(10);
  });
  it('chat speed (Dec 18 2026): the sender names the id, a Retry is the same message, and the bells ring after the answer', () => {
    expect(route).toContain("if (clientId !== null && (typeof clientId !== 'string' || !UUID_RE.test(clientId))) {");
    expect(route).toContain('...(clientId ? { id: clientId } : {}),');
    // A taken id answers with the stored message only when it is THIS sender's, in THIS conversation.
    expect(route).toContain("if (clientId && msgError?.code === '23505') {");
    expect(route).toContain(".eq('id', clientId).eq('conversation_id', conversationId).eq('sender_id', user.id).maybeSingle()");
    expect(route).toContain('already_sent: true');
    // The notifications run inside one function handed to waitUntil; the holds are written before it (they decide who sees the message).
    const notify = route.slice(route.indexOf('const notifyEveryone = async () => {'), route.indexOf('waitUntil(notifyEveryone()'));
    expect(notify).toContain(".from('notifications').insert(notifications)");
    expect(notify).toContain('await notifyChatMentions(supabase, {');
    expect(notify).not.toContain("from('message_holds')");
    expect(route.indexOf("from('message_holds')")).toBeLessThan(route.indexOf('const notifyEveryone = async () => {'));
    expect(route.indexOf('waitUntil(notifyEveryone()')).toBeLessThan(route.indexOf('return NextResponse.json({ message: responseMessage }, { status: 201 });'));
  });
});
