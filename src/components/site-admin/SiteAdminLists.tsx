'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ConfirmModal from '@/components/ConfirmModal';
import { useToast } from '@/components/Toast';
import { FEATURE_FLAGS } from '@/lib/features';
import { agoLabel, type JoinRequestIn, type RegistrationIn, type SiteMessageIn } from '@/lib/site-admin/needs-you';
import {
  MESSAGE_FILTERS,
  MESSAGE_FILTER_LABEL,
  SIGNUP_FILTERS,
  SIGNUP_FILTER_LABEL,
  filterMessages,
  filterSignups,
  messageCounts,
  messageState,
  messagesCsv,
  signupCounts,
  signupState,
  type MessageFilter,
  type SignupFilter,
} from '@/lib/site-admin/lists';
import SiteAdminFrame, { ADMIN_GHOST, ADMIN_SOLID, readJson, type SiteAdminContext } from './SiteAdminFrame';

/**
 * Site admin, Lists (Tom's website spec v2, section 7, "Registrations";
 * Dec 19 2026). One list per thing people send the site: messages from its
 * forms, requests to join, sign ups. Filter chips with counts, the acts each
 * list already has, and a download of what the admin is looking at.
 *
 * Rows are stacked blocks, not a wide table, so the same screen works at
 * 390 px. Reads and writes are the console's own routes; a list the viewer
 * may not read has no tab.
 */

type ListId = 'messages' | 'joins' | 'signups';
const LIST_LABEL: Record<ListId, string> = { messages: 'Messages', joins: 'Requests to join', signups: 'Sign ups' };

const CHIP = 'ea-interactive inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-sm font-semibold';
const CHIP_ON = 'border-brand bg-brand-soft text-primary';
const CHIP_OFF = 'border-border-strong text-secondary';
const LAMP: Record<string, string> = { new: 'bg-amber-400', read: 'bg-gray-400', archived: 'bg-gray-400', inhand: 'bg-sky-500', placed: 'bg-emerald-500', left: 'bg-gray-400' };

const text = (fields: Record<string, unknown>, key: string): string | null => (typeof fields[key] === 'string' && (fields[key] as string).trim() ? (fields[key] as string) : null);

function ListsBody({ ctx }: { ctx: SiteAdminContext }) {
  const { api, consoleHref } = ctx;
  const { showError } = useToast();

  const [loaded, setLoaded] = useState(false);
  const [messages, setMessages] = useState<SiteMessageIn[] | null>(null);
  const [joins, setJoins] = useState<JoinRequestIn[] | null>(null);
  const [signups, setSignups] = useState<RegistrationIn[] | null>(null);
  const [list, setList] = useState<ListId | null>(null);
  const [messageFilter, setMessageFilter] = useState<MessageFilter>('all');
  const [signupFilter, setSignupFilter] = useState<SignupFilter>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [declining, setDeclining] = useState<JoinRequestIn | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [open, archived, joinRes, regRes] = await Promise.all([
        readJson<{ submissions: SiteMessageIn[]; supported?: boolean }>(`${api}/site/forms?state=open`),
        readJson<{ submissions: SiteMessageIn[]; supported?: boolean }>(`${api}/site/forms?state=archived`),
        readJson<{ requests?: JoinRequestIn[] }>(`${api}/join-requests`),
        FEATURE_FLAGS.FEATURE_ORG_REGISTRATION
          ? readJson<{ available?: boolean; registrations?: RegistrationIn[] }>(`${api}/registrations`)
          : Promise.resolve({ status: 0, body: null }),
      ]);
      if (cancelled) return;
      const m = open.body && open.body.supported !== false ? [...open.body.submissions, ...(archived.body?.submissions ?? [])].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)) : null;
      const j = joinRes.body ? (joinRes.body.requests ?? []) : null;
      const s = regRes.body && regRes.body.available !== false ? (regRes.body.registrations ?? []) : null;
      setMessages(m);
      setJoins(j);
      setSignups(s);
      setList(m ? 'messages' : j ? 'joins' : s ? 'signups' : null);
      setNow(new Date());
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const tabs = useMemo(() => {
    const out: { id: ListId; count: number }[] = [];
    if (messages) out.push({ id: 'messages', count: messages.length });
    if (joins) out.push({ id: 'joins', count: joins.length });
    if (signups) out.push({ id: 'signups', count: signups.length });
    return out;
  }, [messages, joins, signups]);

  const patchMessage = useCallback(
    async (id: string, change: { read?: boolean; archived?: boolean }) => {
      setBusy(id);
      try {
        const res = await fetch(`${api}/site/forms`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...change }) });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          showError('Site admin', body.error || 'Could not update the message');
          return;
        }
        const stamp = new Date().toISOString();
        setMessages(rows =>
          (rows ?? []).map(m =>
            m.id !== id
              ? m
              : { ...m, ...(change.read !== undefined ? { readAt: change.read ? stamp : null } : {}), ...(change.archived !== undefined ? { archivedAt: change.archived ? stamp : null } : {}) }
          )
        );
      } catch {
        showError('Site admin', 'Could not update the message');
      } finally {
        setBusy(null);
      }
    },
    [api, showError]
  );

  const decide = useCallback(
    async (request: JoinRequestIn, decision: 'approve' | 'decline') => {
      setBusy(request.id);
      try {
        const res = await fetch(`${api}/join-requests`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: request.id, decision }) });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok && res.status !== 409) {
          showError('Site admin', body.error || 'Could not decide the request');
          return;
        }
        setJoins(rows => (rows ?? []).filter(j => j.id !== request.id));
      } catch {
        showError('Site admin', 'Could not decide the request');
      } finally {
        setBusy(null);
      }
    },
    [api, showError]
  );

  const shownMessages = useMemo(() => filterMessages(messages ?? [], messageFilter), [messages, messageFilter]);
  const shownSignups = useMemo(() => filterSignups(signups ?? [], signupFilter), [signups, signupFilter]);

  const downloadMessages = () => {
    const blob = new Blob([messagesCsv(shownMessages)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `messages-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand" />
      </div>
    );
  }

  if (!list) {
    return (
      <div className="rounded-lg border border-border bg-surface px-4 py-12 text-center" data-site-admin-nolists="">
        <h1 className="text-lg font-bold text-primary">No lists for you here</h1>
        <p className="mt-2 text-sm text-secondary">Messages, requests to join and sign ups show to the people who look after them.</p>
      </div>
    );
  }

  const mCounts = messageCounts(messages ?? []);
  const sCounts = signupCounts(signups ?? []);

  return (
    <>
      <h1 className="sr-only">Site admin: Lists</h1>
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Lists" className="flex flex-wrap gap-2">
          {tabs.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={list === t.id} onClick={() => setList(t.id)} className={`${CHIP} ${list === t.id ? CHIP_ON : CHIP_OFF}`} data-site-admin-list={t.id}>
              {LIST_LABEL[t.id]}
              <span className="text-xs text-tertiary">{t.count}</span>
            </button>
          ))}
        </div>
      )}

      <section aria-label={LIST_LABEL[list]} className="rounded-lg border border-border bg-surface" data-site-admin-list-panel={list}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-lg font-bold text-primary">{LIST_LABEL[list]}</h2>
          {list === 'messages' && (
            <button type="button" onClick={downloadMessages} disabled={shownMessages.length === 0} className={ADMIN_GHOST} data-site-admin-download="messages">
              Download list
            </button>
          )}
          {list === 'signups' && (
            <a href={`${api}/registrations/export`} className={ADMIN_GHOST} data-site-admin-download="signups">
              Download list
            </a>
          )}
        </div>

        {list === 'messages' && (
          <>
            <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3">
              {MESSAGE_FILTERS.map(f => (
                <button key={f} type="button" aria-pressed={messageFilter === f} onClick={() => setMessageFilter(f)} className={`${CHIP} ${messageFilter === f ? CHIP_ON : CHIP_OFF}`} data-site-admin-filter={f}>
                  {MESSAGE_FILTER_LABEL[f]}
                  <span className="text-xs text-tertiary">{mCounts[f]}</span>
                </button>
              ))}
            </div>
            {shownMessages.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-secondary" data-site-admin-empty="">
                {mCounts.all === 0 ? 'No messages yet. They arrive from the contact and interest forms on your site.' : 'Nothing under this filter.'}
              </p>
            ) : (
              <ul>
                {shownMessages.map(m => {
                  const state = messageState(m);
                  const email = text(m.fields, 'email');
                  const phone = text(m.fields, 'phone');
                  const age = text(m.fields, 'ageGroup');
                  const body = text(m.fields, 'message');
                  return (
                    <li key={m.id} className="flex flex-col gap-3 border-b border-border px-4 py-3 last:border-b-0 sm:flex-row sm:items-start" data-site-admin-message={state}>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 text-base font-semibold text-primary">
                          <span className="min-w-0 break-words">{text(m.fields, 'name') ?? 'Someone'}</span>
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-secondary">
                            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${LAMP[state]}`} />
                            {MESSAGE_FILTER_LABEL[state]}
                          </span>
                        </p>
                        <p className="text-sm text-secondary">
                          {m.kind === 'contact' ? 'Contact' : 'Interest'} · {agoLabel(m.createdAt, now)}
                          {age ? ` · ${age}` : ''}
                        </p>
                        {email && (
                          <a href={`mailto:${email}`} className="inline-block break-all text-sm font-semibold text-brand-fg">
                            {email}
                          </a>
                        )}
                        {phone && <p className="text-sm text-secondary">{phone}</p>}
                        {body && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-primary">{body}</p>}
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {state === 'new' && (
                          <button type="button" disabled={busy === m.id} onClick={() => void patchMessage(m.id, { read: true })} className={ADMIN_GHOST} data-site-admin-mark="read">
                            Mark read
                          </button>
                        )}
                        {state !== 'archived' ? (
                          <button type="button" disabled={busy === m.id} onClick={() => void patchMessage(m.id, { archived: true })} className={ADMIN_GHOST} data-site-admin-mark="archive">
                            Archive
                          </button>
                        ) : (
                          <button type="button" disabled={busy === m.id} onClick={() => void patchMessage(m.id, { archived: false })} className={ADMIN_GHOST} data-site-admin-mark="restore">
                            Restore
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="border-t border-border px-4 py-3 text-xs text-tertiary">An archived message is deleted after one year, any other after two.</p>
          </>
        )}

        {list === 'joins' &&
          ((joins ?? []).length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-secondary" data-site-admin-empty="">
              Nobody is waiting to join.
            </p>
          ) : (
            <ul>
              {(joins ?? []).map(j => (
                <li key={j.id} className="flex flex-col gap-3 border-b border-border px-4 py-3 last:border-b-0 sm:flex-row sm:items-center" data-site-admin-join="">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-base font-semibold text-primary">{j.name ?? j.handle ?? 'Someone'}</p>
                    <p className="text-sm text-secondary">Asked {agoLabel(j.createdAt, now)}</p>
                    {j.message && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-primary">{j.message}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button type="button" disabled={busy === j.id} onClick={() => setDeclining(j)} className={ADMIN_GHOST}>
                      Decline
                    </button>
                    <button type="button" disabled={busy === j.id} onClick={() => void decide(j, 'approve')} className={ADMIN_SOLID}>
                      Approve
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ))}

        {list === 'signups' && (
          <>
            <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3">
              {SIGNUP_FILTERS.map(f => (
                <button key={f} type="button" aria-pressed={signupFilter === f} onClick={() => setSignupFilter(f)} className={`${CHIP} ${signupFilter === f ? CHIP_ON : CHIP_OFF}`} data-site-admin-filter={f}>
                  {SIGNUP_FILTER_LABEL[f]}
                  <span className="text-xs text-tertiary">{sCounts[f]}</span>
                </button>
              ))}
            </div>
            {shownSignups.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-secondary" data-site-admin-empty="">
                {sCounts.all === 0 ? 'No sign ups yet.' : 'Nothing under this filter.'}
              </p>
            ) : (
              <ul>
                {shownSignups.map(r => {
                  const state = signupState(r.status);
                  return (
                    <li key={r.id} className="flex flex-col gap-3 border-b border-border px-4 py-3 last:border-b-0 sm:flex-row sm:items-center" data-site-admin-signup={state}>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 text-base font-semibold text-primary">
                          <span className="min-w-0 break-words">{r.athlete?.displayName ?? 'A player'}</span>
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-secondary">
                            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${LAMP[state]}`} />
                            {SIGNUP_FILTER_LABEL[state]}
                          </span>
                        </p>
                        <p className="text-sm text-secondary">
                          {[r.programName, r.divisionName].filter(Boolean).join(' · ') || 'Sign up'} · {agoLabel(r.createdAt, now)}
                        </p>
                      </div>
                      <Link href={`${consoleHref}#registrations`} className={ADMIN_GHOST}>
                        Open
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="border-t border-border px-4 py-3 text-xs text-tertiary">Placing a player on a team is done in the console, where the teams are.</p>
          </>
        )}
      </section>

      <ConfirmModal
        isOpen={declining !== null}
        title="Decline this request?"
        message={declining ? `${declining.name ?? 'This person'} is told the request was declined. The request is removed; they can ask again.` : ''}
        confirmText="Decline"
        cancelText="Keep it"
        onConfirm={() => {
          const request = declining;
          setDeclining(null);
          if (request) void decide(request, 'decline');
        }}
        onCancel={() => setDeclining(null)}
      />
    </>
  );
}

export default function SiteAdminLists() {
  return <SiteAdminFrame active="lists">{ctx => <ListsBody ctx={ctx} />}</SiteAdminFrame>;
}
