import { describe, it, expect } from 'vitest';
import type { QueueItem } from '../../guardian-queue';
import { athleteNamesLine, isActionable, needsCount, needsSummary } from '../needs-count';
import { ringState, setupProgress } from '../athlete-ring';
import { daysLeftLabel, handoverDial } from '../handover-dial';
import { buildReviewDeck, indexAfterRemoval, positionLabel } from '../review-order';

const maya = { id: 'm', name: 'Maya Lee', handle: 'maya', avatarUrl: null };
const theo = { id: 't', name: 'Theo Lee', handle: 'theo', avatarUrl: null };
const post = (id: string, athlete = maya): QueueItem => ({
  kind: 'approve_post', id, athlete, createdAt: '2026-12-01T00:00:00Z', caption: null,
  mediaCount: 0, thumbnailUrl: null, consentBlocked: false, href: '/x',
});
const waiting: QueueItem = { kind: 'waiting_on_child', id: 'w', athlete: maya, createdAt: '2026-12-01T00:00:00Z', contentKind: 'post' };
const consentGap: QueueItem = { kind: 'consent_gap', id: 'c', athlete: theo, consentState: 'none', href: '/x' };
const loginGap: QueueItem = { kind: 'credentials_gap', id: 'l', athlete: theo, href: '/x' };
const risk: QueueItem = { kind: 'risk_signal', id: 'r', athlete: maya, createdAt: '2026-12-01T00:00:00Z', signalKind: 'report_filed' };

describe('needs count', () => {
  it('never counts an item that waits on the athlete', () => {
    expect(isActionable(waiting)).toBe(false);
    expect(needsCount([waiting])).toEqual({ total: 0, byAthlete: {} });
  });
  it('counts per athlete and in total', () => {
    expect(needsCount([post('1'), post('2'), consentGap, waiting])).toEqual({ total: 3, byAthlete: { m: 2, t: 1 } });
  });
  it('a consent gap and a login gap for one athlete count once (one setup card)', () => {
    expect(needsCount([consentGap, loginGap, post('1')])).toEqual({ total: 2, byAthlete: { t: 1, m: 1 } });
  });
  it('summary: review, setup counted once per athlete, the rest as "more"', () => {
    expect(needsSummary([post('1'), consentGap, loginGap])).toBe('1 post to review · 1 setup to finish');
    expect(needsSummary([post('1'), post('2'), risk])).toBe('2 posts to review · 1 more');
    expect(needsSummary([waiting])).toBe('All set');
  });
  it('names line', () => {
    expect(athleteNamesLine([])).toBe('Add your first athlete');
    expect(athleteNamesLine(['Maya'])).toBe('Maya');
    expect(athleteNamesLine(['Maya', 'Theo'])).toBe('Maya and Theo');
    expect(athleteNamesLine(['Maya', 'Theo', 'Ari', 'Bo'])).toBe('Maya, Theo and 2 more');
  });
});

describe('athlete ring and setup meter', () => {
  it('green only with approved consent and a login', () => {
    expect(ringState('approved', true)).toBe('ok');
    expect(ringState('approved', false)).toBe('setup');
    expect(ringState('pending_review', true)).toBe('setup');
  });
  it('progress and the next step', () => {
    expect(setupProgress('none', false, 'p')).toEqual({ done: 1, total: 3, next: { label: 'Sign consent', href: '/app/guardian/consent/p' } });
    expect(setupProgress('approved', false, 'p')).toEqual({ done: 2, total: 3, next: { label: 'Set up login', href: '/app/guardian/credentials/p' } });
    expect(setupProgress('pending_review', true, 'p')).toEqual({ done: 2, total: 3, next: null });
    expect(setupProgress('approved', true, 'p')).toEqual({ done: 3, total: 3, next: null });
  });
});

describe('handover dial', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  it('rounds days up and never exceeds the period', () => {
    expect(handoverDial('2026-12-08T12:00:00Z', now)).toEqual({ segments: 7, remaining: 5, daysLeft: 5 });
    expect(handoverDial('2026-12-03T13:00:00Z', now)).toEqual({ segments: 7, remaining: 1, daysLeft: 1 });
    expect(handoverDial('2026-12-30T12:00:00Z', now).remaining).toBe(7);
  });
  it('ended or unknown', () => {
    expect(handoverDial('2026-12-03T11:00:00Z', now)).toEqual({ segments: 7, remaining: 0, daysLeft: 0 });
    expect(handoverDial(null, now).remaining).toBe(7);
    expect(daysLeftLabel(0)).toBe('Any moment now');
    expect(daysLeftLabel(1)).toBe('1 day left');
    expect(daysLeftLabel(5)).toBe('5 days left');
  });
});

describe('review deck', () => {
  const e = (kind: 'post' | 'comment', id: string, athleteId: string, createdAt: string) => ({ kind, id, athleteId, createdAt, item: id });
  it('oldest first across posts and comments, filtered by athlete', () => {
    const deck = buildReviewDeck([e('post', 'p2', 'm', '2026-12-02'), e('post', 'p1', 't', '2026-12-01')], [e('comment', 'c1', 'm', '2026-12-01T06:00')]);
    expect(deck.map(d => d.id)).toEqual(['p1', 'c1', 'p2']);
    expect(buildReviewDeck([e('post', 'p2', 'm', '2026-12-02'), e('post', 'p1', 't', '2026-12-01')], [], 'm').map(d => d.id)).toEqual(['p2']);
  });
  it('position after an entry is handled', () => {
    expect(indexAfterRemoval(0, 1)).toBe(0);
    expect(indexAfterRemoval(1, 1)).toBe(0);
    expect(indexAfterRemoval(0, 0)).toBe(-1);
    expect(positionLabel(0, 2)).toBe('1 of 2');
    expect(positionLabel(0, 0)).toBe('');
  });
});
