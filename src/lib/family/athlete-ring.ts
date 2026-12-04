// Family console: the ring around an athlete's avatar and the setup meter.
// Pure, built on the console's existing setup checklist.

import type { ConsentState } from '../consent';
import { buildSetupChecklist } from '../guardian-rollup';

/** ok = solid green ring; setup = dashed amber ring. */
export type RingState = 'ok' | 'setup';

export function ringState(consentState: ConsentState, hasLogin: boolean): RingState {
  return consentState === 'approved' && hasLogin ? 'ok' : 'setup';
}

export interface SetupProgress {
  done: number;
  total: number;
  /** The next thing to do, or null when setup is finished or only waiting. */
  next: { label: string; href: string } | null;
}

export function setupProgress(consentState: ConsentState, hasLogin: boolean, profileId: string): SetupProgress {
  const steps = buildSetupChecklist(consentState, hasLogin, profileId);
  if (!steps) return { done: 3, total: 3, next: null };
  const done = steps.filter(s => s.state === 'done').length;
  const action = steps.find(s => s.state === 'action' && s.href);
  const next = action
    ? { label: action.key === 'consent' ? 'Sign consent' : 'Set up login', href: action.href as string }
    : null;
  return { done, total: steps.length, next };
}
