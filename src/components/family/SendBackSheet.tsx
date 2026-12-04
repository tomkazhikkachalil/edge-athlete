'use client';

import { useState } from 'react';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { BTN_GHOST, BTN_PRIMARY } from './ui';

const NOTE_MAX = 500;
const QUICK_NOTES = ['Crop out the street sign', 'Remove your last name', 'Different photo'];

/**
 * Screen 3, "Send back": quick notes or the guardian's own, then "Send to
 * [Athlete]". The note is optional, as it is today. Mount with a per-target
 * `key` so each opening starts clean.
 */
export default function SendBackSheet({
  athleteName,
  busy,
  onSend,
  onCancel,
}: {
  athleteName: string;
  busy: boolean;
  onSend: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState('');
  const [own, setOwn] = useState(false);
  useBodyScrollLock(true);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Send back to ${athleteName}`}>
      <div className="max-h-modal w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface-raised p-4 shadow-xl sm:rounded-2xl sm:p-6">
        <h2 className="text-lg font-bold text-primary">Send back to {athleteName}</h2>
        <p className="mt-1 text-sm text-secondary">
          {athleteName} can edit and resend it. Nobody else sees it in the meantime.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {QUICK_NOTES.map(q => (
            <button
              key={q}
              type="button"
              aria-pressed={!own && note === q}
              onClick={() => { setOwn(false); setNote(note === q && !own ? '' : q); }}
              className={`min-h-[44px] rounded-xl border px-3 text-sm font-medium transition-colors ${!own && note === q ? 'border-brand bg-brand-soft text-brand-fg-strong' : 'border-border-strong text-secondary hover:bg-surface-muted'}`}
            >
              {q}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={own}
            onClick={() => { setOwn(true); setNote(''); }}
            className={`min-h-[44px] rounded-xl border px-3 text-sm font-medium transition-colors ${own ? 'border-brand bg-brand-soft text-brand-fg-strong' : 'border-border-strong text-secondary hover:bg-surface-muted'}`}
          >
            Write my own note
          </button>
        </div>
        {own && (
          <div className="mt-3">
            <label htmlFor="family-send-back-note" className="sr-only">Note for {athleteName}</label>
            <textarea
              id="family-send-back-note"
              value={note}
              onChange={e => setNote(e.target.value.slice(0, NOTE_MAX))}
              rows={3}
              placeholder="What should they change?"
              className="w-full resize-none rounded-xl border border-border-strong bg-surface px-3 py-2 text-base text-primary"
            />
            <p className="mt-1 text-right text-xs text-muted">{note.length}/{NOTE_MAX}</p>
          </div>
        )}
        <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_GHOST}>Keep reviewing</button>
          <button type="button" onClick={() => onSend(note.trim())} disabled={busy} className={BTN_PRIMARY}>
            {busy ? 'Sending…' : `Send to ${athleteName}`}
          </button>
        </div>
      </div>
    </div>
  );
}
