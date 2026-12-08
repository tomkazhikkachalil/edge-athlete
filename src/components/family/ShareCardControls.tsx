'use client';

// Family console, Phase 6c (330): the recruiting share card on the
// Recruiting row. A guardian makes a link to the athlete's stats card that
// ends by itself (7, 30 or 90 days) and can be turned off at any time. The
// link is shown once, when it is made: only its fingerprint is kept.

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/Toast';
import { SHARE_DAYS, type ShareDays } from '@/lib/family/share-card';
import { LoadFailed, loadFailed } from './ui';

const BTN = 'inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-sm font-semibold transition-colors disabled:opacity-50';

export default function ShareCardControls({ athleteId, firstName }: { athleteId: string; firstName: string }) {
  const { showError } = useToast();
  const [copied, setCopied] = useState(false);
  const [share, setShare] = useState<{ expiresAt: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [days, setDays] = useState<ShareDays>(30);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = `/api/guardian/athletes/${athleteId}/share-card`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) setShare(((await res.json()) as { share: { expiresAt: string } | null }).share);
      setFailed(!res.ok && loadFailed(res.status));
      setReady(res.ok);
    } catch {
      setFailed(true);
    }
  }, [url]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state lands after the await
    void load();
  }, [load]);

  const send = async (method: 'POST' | 'DELETE') => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ days }) : undefined });
      const json = (await res.json().catch(() => ({}))) as { share?: { expiresAt: string } | null; path?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'Could not save the change');
      setShare(json.share ?? null);
      setLink(json.path ? `${window.location.origin}${json.path}` : null);
      setCopied(false);
    } catch (e) {
      showError('Share card', e instanceof Error ? e.message : 'Could not save the change');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      showError('Share card', 'Could not copy. Press and hold the link to copy it.');
    }
  };

  if (!ready) return failed ? <LoadFailed what="The share card" onRetry={() => void load()} /> : null;
  const until = share ? new Date(share.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  return (
    <div className="mt-4 border-t border-border-subtle pt-4" data-family-share-card={share ? 'on' : 'off'}>
      <p className="text-sm font-semibold text-primary">Share card</p>
      <p className="mt-1 text-xs text-muted">
        A link to {firstName}&rsquo;s stats card for a coach or a scout: name, photo, sport, school, class year and headline numbers. Anyone with the link can open it, without an account. It cannot be used to message {firstName}, and it works whatever Recruiting is set to above.
      </p>
      {share ? (
        <>
          <p className="mt-3 text-sm text-secondary" data-family-share-until="">The link works until {until}.</p>
          {link && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 basis-48 break-all rounded-xl border border-border px-3 py-2 text-xs text-secondary" data-family-share-link="">{link}</p>
              <button type="button" onClick={() => void copy()} className={`${BTN} border-brand/50 text-brand-fg`}>{copied ? 'Copied' : 'Copy link'}</button>
            </div>
          )}
          {link ? (
            <p className="mt-2 text-xs text-muted">Copy it now: for safety the link is shown only this once.</p>
          ) : (
            <p className="mt-2 text-xs text-muted">The link itself was shown when it was made. Lost it? Make a new one; the old one stops working.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void send('DELETE')} className={`${BTN} border-border-strong text-secondary`} data-family-share-off="">Turn off the link</button>
          </div>
        </>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="How long the link works">
          {SHARE_DAYS.map(d => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className={`${BTN} ${days === d ? 'border-brand bg-brand-soft text-brand-fg-strong' : 'border-border-strong text-muted hover:text-primary'}`}
            >
              {d} days
            </button>
          ))}
        </div>
        <button type="button" disabled={busy} onClick={() => void send('POST')} className={`${BTN} border-brand/50 text-brand-fg`} data-family-share-make="">
          {share ? 'Make a new link' : 'Make a link'}
        </button>
      </div>
    </div>
  );
}
