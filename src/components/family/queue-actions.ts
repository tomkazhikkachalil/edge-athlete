// Family console: the inline "Needs you" decisions. Each one is the SAME
// request today's console sends (app/guardian/page.tsx) — no new endpoint,
// no new behaviour; the server re-checks the guardian's access every time.

import type { QueueItem } from '@/lib/guardian-queue';

type Kind<K extends QueueItem['kind']> = Extract<QueueItem, { kind: K }>;
export type YesNoItem = Kind<'follow_request' | 'calendar_invite' | 'roster_invite' | 'photo_consent' | 'contact_request' | 'control_ask' | 'cochat_request' | 'control_agreement' | 'club_coach' | 'ride_needed'>;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function send(url: string, init: RequestInit, fallback: string): Promise<void> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || fallback);
}

export function isYesNo(item: QueueItem): item is YesNoItem {
  return (
    item.kind === 'follow_request' ||
    item.kind === 'calendar_invite' ||
    item.kind === 'roster_invite' ||
    item.kind === 'photo_consent' ||
    item.kind === 'contact_request' ||
    item.kind === 'control_ask' ||
    item.kind === 'cochat_request' ||
    item.kind === 'control_agreement' ||
    item.kind === 'club_coach' ||
    item.kind === 'ride_needed'
  );
}

export function decideYesNo(item: YesNoItem, yes: boolean): Promise<void> {
  switch (item.kind) {
    case 'ride_needed':
      return send(`/api/guardian/athletes/${item.athlete.id}/rides`, {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify(yes ? { eventId: item.event.id, action: 'take' } : { eventId: item.event.id, action: 'ask', askedId: item.askTarget?.id }),
      }, 'Could not save the change');
    case 'club_coach':
      return send(`/api/guardian/athletes/${item.athlete.id}/safety`, {
        method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ coachNoted: item.coach.id, clubVerified: yes ? 'pre_approved' : 'ask' }),
      }, 'Could not record the decision');
    case 'control_agreement':
      return send(`/api/guardian/control-agreements/${item.id}`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ decision: yes ? 'agree' : 'not_yet' }),
      }, 'Could not record the decision');
    case 'cochat_request':
      return send(`/api/guardian/athletes/${item.athlete.id}/cochats/${item.id}`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ decision: yes ? 'join' : 'decline' }),
      }, yes ? 'Could not join the chat' : 'Could not record the decision');
    case 'control_ask':
      return send(`/api/guardian/control-asks/${item.id}`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ decision: yes ? 'allow' : 'not_yet' }),
      }, 'Could not record the decision');
    case 'follow_request':
      return send('/api/followers', {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ action: yes ? 'accept' : 'reject', followId: item.id, profileId: item.athlete.id }),
      }, 'Could not update the request');
    case 'calendar_invite':
      return send(`/api/calendar/events/${item.event.id}/respond`, {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ status: yes ? 'accepted' : 'declined', scope: 'this', targetProfileId: item.athlete.id }),
      }, 'Could not respond to the invite');
    case 'roster_invite': {
      const base = `/api/${item.org.side}s/${item.org.id}/roster`;
      return yes
        ? send(base, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ action: 'accept', profileId: item.athlete.id }) }, 'Could not update the invitation')
        : send(`${base}?profileId=${item.athlete.id}&as=guardian`, { method: 'DELETE' }, 'Could not update the invitation');
    }
    case 'photo_consent':
      return send(`/api/${item.org.side}s/${item.org.id}/roster`, {
        method: 'PATCH', headers: JSON_HEADERS,
        body: JSON.stringify({ action: 'set_photo_consent', profileId: item.athlete.id, consent: yes }),
      }, 'Could not record the decision');
    case 'contact_request':
      return send(`/api/guardian/athletes/${item.athlete.id}/contacts`, {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ contactProfileId: item.requester.id, decision: yes ? 'approve' : 'deny' }),
      }, 'Could not record the decision');
  }
}

export function yesNoLabels(item: YesNoItem): [yes: string, no: string] {
  if (item.kind === 'contact_request') return ['Approve', 'Deny'];
  if (item.kind === 'photo_consent') return ['Allow', 'Don’t allow'];
  if (item.kind === 'control_ask') return ['Allow', 'Not yet'];
  if (item.kind === 'cochat_request') return ['Join the chat', 'Decline'];
  if (item.kind === 'control_agreement') return ['Agree', 'Not yet'];
  if (item.kind === 'club_coach') return ['Pre-approve', 'Ask each time'];
  // No other manager to ask: one button.
  if (item.kind === 'ride_needed') return ['I will', item.askTarget ? `Ask ${item.askTarget.firstName}` : ''];
  if (item.kind === 'follow_request') return ['Allow', 'Decline'];
  return ['Accept', 'Decline'];
}

export function acknowledgeSignal(item: Kind<'risk_signal'>): Promise<void> {
  return send(`/api/guardian/risk-signals/${item.id}`, { method: 'PATCH' }, 'Could not acknowledge the signal');
}

export function decideAgePreset(item: Kind<'age_preset_prompt'>, decision: 'apply' | 'keep'): Promise<void> {
  return send('/api/guardian/age-preset', {
    method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ transferId: item.id, decision }),
  }, 'Could not record the decision');
}

/** Co-posting (324): take back a post still waiting for the athlete's OK.
 *  The same delete every post uses; the server re-checks the guardian. */
export function cancelCoPost(postId: string): Promise<void> {
  return send(`/api/posts?postId=${encodeURIComponent(postId)}`, { method: 'DELETE' }, 'Could not cancel the post');
}

export type ReviewAction = 'approve' | 'reject' | 'request_changes';

export function decidePost(postId: string, action: ReviewAction, note?: string): Promise<void> {
  return send('/api/posts', {
    method: 'PATCH', headers: JSON_HEADERS,
    body: JSON.stringify(action === 'request_changes' ? { postId, action, note: note ?? '' } : { postId, action }),
  }, action === 'request_changes' ? 'Could not send it back' : 'Could not update the post');
}

export function decideComment(commentId: string, postId: string, action: ReviewAction, note?: string): Promise<void> {
  return send('/api/comments', {
    method: 'PATCH', headers: JSON_HEADERS,
    body: JSON.stringify(action === 'request_changes' ? { commentId, postId, action, note: note ?? '' } : { commentId, postId, action }),
  }, action === 'request_changes' ? 'Could not send it back' : 'Could not update the comment');
}
