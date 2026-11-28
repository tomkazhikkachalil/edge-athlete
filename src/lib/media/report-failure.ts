/**
 * A media failure the app CAUGHT, sent to the error reporter (Nov 28 2026).
 * Uploads go straight from the phone to storage, so a refusal there never
 * reaches our server, and a caught error never reaches the reporter by
 * itself: until this, a failed upload on someone's phone left no trace
 * anywhere. Facts about the file only (kind, type, size) — never its name,
 * never its bytes. A no-op without a DSN; a failure to report is nothing.
 */

import { captureMessage } from '@/lib/observability/sentry-browser';

export interface MediaFailure {
  /** Where it happened: "queue-upload", "hole-attach", … */
  step: string;
  /** The queue's failure kind, when there is one. */
  kind?: string;
  message: string;
  file?: { type: string; size: number } | null;
}

/** The reporter's payload — pure, so the shape is pinned by a test. */
export function mediaFailureContext(failure: MediaFailure): { level: 'warning'; tags: Record<string, string>; extra: Record<string, string | number> } {
  const type = failure.file?.type || 'unknown';
  return {
    level: 'warning',
    tags: { area: 'media', step: failure.step, ...(failure.kind ? { failure: failure.kind } : {}), media: type.split('/')[0] || 'unknown' },
    extra: { message: failure.message.slice(0, 300), type, megabytes: failure.file ? Math.round((failure.file.size / (1024 * 1024)) * 10) / 10 : -1 },
  };
}

/** Being offline is not a fault worth a report. */
export function reportMediaFailure(failure: MediaFailure): void {
  if (failure.kind === 'offline') return;
  try {
    captureMessage(`[media] ${failure.step} failed`, mediaFailureContext(failure));
  } catch {
    /* reporting never becomes a second error */
  }
}
