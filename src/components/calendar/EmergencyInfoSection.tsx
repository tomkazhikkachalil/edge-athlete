'use client';

// Family console, Phase 6b: a managed athlete's emergency info for the
// event's coach, from one hour before the event to one hour after it. The
// section hides itself for everyone the route answers 404 (not this
// event's staff). Each "Show" is one request and one line in the family's
// record: nothing sensitive is loaded until it is asked for.

import { useEffect, useState } from 'react';

interface Shown { name: string; contactName: string | null; contactPhone: string | null; medicalNotes: string | null }

export default function EmergencyInfoSection({ eventId }: { eventId: string }) {
  const [athletes, setAthletes] = useState<Array<{ profileId: string; name: string }> | null>(null);
  const [shown, setShown] = useState<Record<string, Shown>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/calendar/events/${eventId}/emergency`, { cache: 'no-store' });
        if (!res.ok) return;
        const json = (await res.json()) as { open: boolean; athletes: Array<{ profileId: string; name: string }> };
        if (!cancelled && json.open) setAthletes(json.athletes);
      } catch {
        // Hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  if (!athletes || athletes.length === 0) return null;

  const show = async (profileId: string) => {
    if (busy) return;
    setBusy(profileId);
    try {
      const res = await fetch(`/api/calendar/events/${eventId}/emergency`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId }),
      });
      if (res.ok) {
        const info = (await res.json()) as Shown;
        setShown(s => ({ ...s, [profileId]: info }));
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="border-t border-border-subtle pt-3" data-emergency-info="">
      <p className="text-sm font-semibold text-primary">Emergency info</p>
      <p className="mb-2 text-xs text-muted">Shared by a guardian for this event only. Each view is recorded for the family.</p>
      <ul className="space-y-2">
        {athletes.map(a => {
          const info = shown[a.profileId];
          return (
            <li key={a.profileId} className="rounded-lg border border-border p-3" data-emergency-athlete={a.profileId}>
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-primary">{a.name}</p>
                {!info && (
                  <button
                    type="button"
                    disabled={busy === a.profileId}
                    onClick={() => void show(a.profileId)}
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-border-strong px-3 text-sm font-semibold text-secondary transition-colors hover:bg-surface-muted disabled:opacity-50"
                  >
                    Show
                  </button>
                )}
              </div>
              {info && (
                <dl className="mt-2 space-y-1 text-sm text-secondary" data-emergency-shown="">
                  {(info.contactName || info.contactPhone) && (
                    <div>
                      <dt className="text-xs text-muted">Emergency contact</dt>
                      <dd>
                        {info.contactName}
                        {info.contactName && info.contactPhone ? ' · ' : ''}
                        {info.contactPhone && <a href={`tel:${info.contactPhone}`} className="font-semibold text-brand-fg">{info.contactPhone}</a>}
                      </dd>
                    </div>
                  )}
                  {info.medicalNotes && (
                    <div>
                      <dt className="text-xs text-muted">Medical notes</dt>
                      <dd className="whitespace-pre-wrap">{info.medicalNotes}</dd>
                    </div>
                  )}
                </dl>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
