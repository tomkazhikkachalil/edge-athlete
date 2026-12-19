'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import FaIcon from '@/components/FaIcon';
import { faImage } from '@/lib/icons/fa/image';
import { faXmark } from '@/lib/icons/fa/xmark';
import { ORG_ROUTE_FAMILY, isOrgKind } from '@/lib/orgs/org-ref';
import { getAllSports } from '@/lib/sports/SportRegistry';
import { appBaseUrl, orgSitePath } from '@/lib/org-sites/urls';
import { parseThemeTokens } from '@/lib/org-sites/validate';
import {
  SETUP_DEFAULT_MAIN,
  SETUP_DEFAULT_SECOND,
  SETUP_DESIGN_NAME,
  SETUP_MAIN_COLOURS,
  SETUP_SECOND_COLOURS,
  SETUP_STEPS,
  SETUP_STEP_LABEL,
  cleanAddressInput,
  defaultSectionState,
  monogramOf,
  sectionPagesLabel,
  sectionStateFromModules,
  setupPageCount,
  setupReadyFor,
  setupSectionsFor,
  type SetupColour,
  type SetupSectionId,
  type SetupSectionState,
} from '@/lib/site-builder/setup';
import SetupPreview from './SetupPreview';

/**
 * The five-step website setup (Tom's spec v2 of 8 Dec 2026, built Dec 19 2026):
 * Sport → Address → Look → Sections → Admin, with the site sketched beside the
 * steps the whole time. Golf first; every other sport reads "Soon" and keeps
 * the console's own card until its section list exists.
 *
 * Nothing is written until "Create my site": then ONE call makes the site and
 * stores the sections and the look in its draft (`/site/setup`), the logo and
 * the cover photo upload after it (they need the site's id), and the owner
 * lands on the console's Website section. On a site that exists the same
 * screen is "Edit site": the address is locked and the button saves.
 *
 * From 1024 px the steps and the preview sit side by side; under it the steps
 * stack and the preview opens from a Preview button. Under 768 px a notice
 * comes first, once per site ("Best on a bigger screen").
 */

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

interface SiteBody {
  site: { id: string; subdomain: string; theme_token_set: unknown; hero_config: unknown; published_at: string | null } | null;
  modules: { module_key: string; enabled: boolean }[];
}

interface SlugCheck {
  slug: string;
  availability: string;
  verdict: string;
  reason?: string;
}

interface AdminInvite {
  email: string;
  inviteUrl: string;
  emailSent: boolean;
}

const LABEL = 'text-xs font-semibold uppercase tracking-widest text-tertiary';
const INPUT = 'min-h-[48px] w-full rounded-lg border border-border-strong bg-surface px-4 text-base text-primary outline-none';
const GHOST = 'ea-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-secondary disabled:opacity-50';
const TILE = 'ea-interactive flex min-h-[48px] items-center justify-center rounded-lg border px-3 text-sm font-semibold';
const TILE_ON = 'border-brand bg-brand-soft text-primary';
const TILE_OFF = 'border-border-strong text-secondary';

const noticeKey = (orgId: string) => `site-setup:notice:${orgId}`;

function GoldSwitch({ on, label, onChange, hook }: { on: boolean; label: string; onChange: () => void; hook?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onChange} className="inline-flex min-h-[44px] shrink-0 items-center" data-setup-switch={hook}>
      <span aria-hidden="true" className={`relative h-7 w-[50px] rounded-full border-2 transition-colors ${on ? 'border-amber-400 bg-amber-400/25' : 'border-border-strong bg-surface-sunken'}`}>
        <span className={`absolute left-0 top-0.5 h-5 w-5 rounded-full transition-transform ${on ? 'translate-x-[24px] bg-amber-400' : 'translate-x-0.5 bg-gray-400'}`} />
      </span>
    </button>
  );
}

function Swatches({ list, value, onPick, hook }: { list: readonly SetupColour[]; value: string; onPick: (hex: string) => void; hook: string }) {
  return (
    <div className="flex flex-wrap gap-3">
      {list.map(c => (
        <button
          key={c.hex}
          type="button"
          aria-label={c.name}
          aria-pressed={value === c.hex}
          onClick={() => onPick(c.hex)}
          className={`h-11 w-11 rounded-full border-2 ${value === c.hex ? 'border-primary ring-2 ring-brand ring-offset-2 ring-offset-surface' : 'border-border-strong'}`}
          style={{ backgroundColor: c.hex }}
          data-setup-swatch={hook}
        />
      ))}
    </div>
  );
}

export default function SiteSetup() {
  const params = useParams();
  const router = useRouter();
  const side = params.side as string;
  const orgId = params.id as string;
  const validSide = isOrgKind(side);
  const plural = ORG_ROUTE_FAMILY[validSide ? side : 'club'];
  const consoleHref = `/app/org/${side}/${orgId}`;

  const { user, profile, initialAuthCheckComplete } = useAuth();
  const { showError, showNotice } = useToast();
  const isDesktop = useIsDesktop();

  const [load, setLoad] = useState<LoadState>('loading');
  const [reloadKey, setReloadKey] = useState(0);
  const [sportKey, setSportKey] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [existing, setExisting] = useState<SiteBody['site']>(null);

  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [ideas, setIdeas] = useState<{ slug: string; available: boolean }[]>([]);
  const [check, setCheck] = useState<SlugCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [main, setMain] = useState(SETUP_DEFAULT_MAIN);
  const [second, setSecond] = useState(SETUP_DEFAULT_SECOND);
  const [appearance, setAppearance] = useState<'light' | 'dark'>('dark');
  const [state, setState] = useState<SetupSectionState>(() => defaultSectionState([]));
  const [logo, setLogo] = useState<{ file: File; url: string } | null>(null);
  const [cover, setCover] = useState<{ file: File; url: string } | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [inviting, setInviting] = useState(false);
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [saving, setSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [notice, setNotice] = useState(false);

  const logoInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);

  const sections = useMemo(() => setupSectionsFor(sportKey), [sportKey]);
  const ready = setupReadyFor(sportKey);
  const host = useMemo(() => {
    const base = appBaseUrl().replace(/^https?:\/\//, '');
    return `${base}${orgSitePath('').replace(/\/$/, '')}`;
  }, []);

  // ── Load: the organization, the viewer's role, the site if there is one ────
  useEffect(() => {
    if (!validSide || !user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const [orgRes, capsRes, siteRes] = await Promise.all([
          fetch(`/api/${plural}/${orgId}`),
          fetch(`/api/${plural}/${orgId}/capabilities`),
          fetch(`/api/${plural}/${orgId}/site`, { cache: 'no-store' }),
        ]);
        if (cancelled) return;
        if (siteRes.status === 401 || siteRes.status === 403 || siteRes.status === 404) {
          setLoad('forbidden');
          return;
        }
        if (!orgRes.ok || !siteRes.ok) {
          setLoad('error');
          return;
        }
        const org = await orgRes.json();
        const caps = capsRes.ok ? await capsRes.json() : {};
        const body = (await siteRes.json()) as SiteBody;
        if (cancelled) return;
        const row = org.league ?? org.club;
        const sport = (org.league?.sport_key ?? org.primarySport ?? row?.sport_key ?? null) as string | null;
        const orgNameNow = (row?.name ?? '') as string;
        const list = setupSectionsFor(sport);
        setSportKey(sport);
        setIsOwner(caps.isOwner === true);
        setExisting(body.site);
        if (body.site) {
          const tokens = parseThemeTokens(body.site.theme_token_set);
          setName(tokens.wordmark ?? orgNameNow);
          setSlug(body.site.subdomain);
          if (tokens.accent) setMain(tokens.accent);
          if (tokens.second) setSecond(tokens.second);
          if (tokens.appearance) setAppearance(tokens.appearance);
          setState(sectionStateFromModules(list, body.modules));
        } else {
          setName(orgNameNow);
          setState(defaultSectionState(list));
          const optRes = await fetch(`/api/${plural}/${orgId}/site/slug-options`);
          if (cancelled) return;
          if (optRes.ok) {
            const opts = (await optRes.json()) as { suggestions?: { slug: string; available: boolean }[] };
            const suggestions = opts.suggestions ?? [];
            setIdeas(suggestions);
            const first = suggestions.find(s => s.available);
            if (first) {
              setSlug(first.slug);
              setCheck({ slug: first.slug, availability: 'available', verdict: 'ok' });
            }
          }
        }
        // The phone notice: once per site, under 768 px.
        let seen = false;
        try {
          seen = window.localStorage.getItem(noticeKey(orgId)) === '1';
        } catch {
          seen = false;
        }
        setNotice(!seen && window.matchMedia('(max-width: 767px)').matches);
        setLoad('ready');
      } catch {
        if (!cancelled) setLoad('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [validSide, plural, orgId, user?.id, reloadKey]);

  // The picked files' object URLs are released when the screen goes away.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach(u => URL.revokeObjectURL(u)), []);

  // ── The address check (advisory; the create call checks again) ────────────
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkSeq = useRef(0);
  useEffect(() => () => { if (checkTimer.current) clearTimeout(checkTimer.current); }, []);
  const runCheck = useCallback(
    (value: string) => {
      if (checkTimer.current) clearTimeout(checkTimer.current);
      const seq = ++checkSeq.current;
      if (!value) {
        setCheck(null);
        setChecking(false);
        return;
      }
      setChecking(true);
      checkTimer.current = setTimeout(async () => {
        try {
          const res = await fetch(`/api/${plural}/${orgId}/site/slug-options?candidate=${encodeURIComponent(value)}`);
          const body = (await res.json().catch(() => ({}))) as { candidate?: SlugCheck };
          if (seq !== checkSeq.current) return;
          setCheck(body.candidate ?? null);
        } catch {
          if (seq === checkSeq.current) setCheck(null);
        } finally {
          if (seq === checkSeq.current) setChecking(false);
        }
      }, 350);
    },
    [plural, orgId]
  );

  const onSlug = (raw: string) => {
    const value = cleanAddressInput(raw);
    setSlug(value);
    setCheck(null);
    runCheck(value);
  };

  // ── Changing the address of a site that exists (step 3, Dec 19 2026) ───────
  // Its own act, sent at once (the address is not part of the draft): the old
  // address keeps forwarding and is kept for this site for twelve months.
  const [changing, setChanging] = useState(false);
  const [changeBusy, setChangeBusy] = useState(false);
  const startChange = async () => {
    setChanging(true);
    try {
      const res = await fetch(`/api/${plural}/${orgId}/site/slug-options`);
      if (res.ok) setIdeas(((await res.json()) as { suggestions?: { slug: string; available: boolean }[] }).suggestions ?? []);
    } catch {
      // The ideas are a help, not a need: the field still checks what is typed.
    }
  };
  const stopChange = () => {
    setChanging(false);
    setSlug(existing?.subdomain ?? '');
    setCheck(null);
    setChecking(false);
    checkSeq.current++;
  };
  const changeAddress = async () => {
    if (!existing || slug === existing.subdomain) return;
    setChangeBusy(true);
    try {
      const res = await fetch(`/api/${plural}/${orgId}/site/address`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subdomain: slug }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; subdomain?: string };
      if (!res.ok || !body.subdomain) {
        showError('Website', body.error || 'Could not change the address');
        return;
      }
      setExisting({ ...existing, subdomain: body.subdomain });
      setSlug(body.subdomain);
      setChanging(false);
      setCheck(null);
      showNotice('Website', 'Address changed. The old one forwards to it.');
    } catch {
      showError('Website', 'Could not change the address');
    } finally {
      setChangeBusy(false);
    }
  };
  const editingAddress = !existing || changing;

  const addressStatus: { text: string; tone: 'free' | 'bad' | 'wait' } = existing && (!changing || slug === existing.subdomain)
    ? { text: 'Yours', tone: 'free' }
    : !slug
      ? { text: 'Type an address', tone: 'wait' }
      : checking || !check || check.slug !== slug
        ? { text: 'Checking', tone: 'wait' }
        : check.availability === 'taken'
          ? { text: 'Taken', tone: 'bad' }
          : check.availability === 'reserved'
            ? { text: 'Reserved', tone: 'bad' }
            : check.availability === 'invalid' || check.verdict === 'refused'
              ? { text: 'Not allowed', tone: 'bad' }
              : { text: 'Free', tone: 'free' };
  const addressOk = !!existing || addressStatus.tone === 'free';
  const addressReason = editingAddress && check && check.slug === slug
    ? check.availability === 'invalid'
      ? 'Lowercase letters, numbers and hyphens. At least 3 characters.'
      : check.verdict !== 'ok' && check.availability === 'available'
        ? (check.reason ?? null)
        : null
    : null;

  const pick = (kind: 'logo' | 'cover', file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showError('Website', 'Pick a picture');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showError('Website', 'The picture must be under 10 MB');
      return;
    }
    const url = URL.createObjectURL(file);
    urls.current.push(url);
    if (kind === 'logo') setLogo({ file, url });
    else setCover({ file, url });
  };

  const addAdmin = async () => {
    const email = adminEmail.trim().toLowerCase();
    if (!email) return;
    setInviting(true);
    try {
      const res = await fetch(`/api/${plural}/${orgId}/staff/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, grant: { role: 'admin' } }),
      });
      const body = (await res.json().catch(() => ({}))) as { inviteUrl?: string; emailSent?: boolean; error?: string };
      if (!res.ok || !body.inviteUrl) {
        showError('Website', body.error || 'Could not invite that person');
        return;
      }
      setInvites(list => [...list.filter(i => i.email !== email), { email, inviteUrl: body.inviteUrl as string, emailSent: body.emailSent === true }]);
      setAdminEmail('');
    } catch {
      showError('Website', 'Could not invite that person');
    } finally {
      setInviting(false);
    }
  };

  const copy = async (text: string, said: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showNotice('Website', said);
    } catch {
      showError('Website', 'Could not copy. Select the link and copy it.');
    }
  };

  // ── Create my site / Save ─────────────────────────────────────────────────
  const finish = async () => {
    if (!addressOk) {
      setStep(1);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/${plural}/${orgId}/site/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(existing ? {} : { subdomain: slug }), name: name.trim(), main, second, appearance, sections: state }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; created?: boolean };
      if (!res.ok) {
        showError('Website', body.error || 'Could not set up the site');
        // The site may have been made before the failure: read it again so the address locks.
        if (body.created) setReloadKey(k => k + 1);
        return;
      }
      // The pictures need the site's id, so they go up after it exists. A
      // failed picture never undoes the site: it is said, and Edit site retries.
      const missed: string[] = [];
      if (logo) {
        const form = new FormData();
        form.append('logo', logo.file);
        const up = await fetch(`/api/${plural}/${orgId}/site/logo`, { method: 'POST', body: form }).catch(() => null);
        if (!up?.ok) missed.push('logo');
      }
      if (cover) {
        const form = new FormData();
        form.append('image', cover.file);
        const up = await fetch(`/api/${plural}/${orgId}/site/assets`, { method: 'POST', body: form }).catch(() => null);
        const upBody = up?.ok ? ((await up.json().catch(() => ({}))) as { path?: string }) : {};
        let stored = false;
        if (upBody.path) {
          // The cover is one field of the welcome; the rest is sent back as it is.
          const now = await fetch(`/api/${plural}/${orgId}/site`, { cache: 'no-store' }).catch(() => null);
          const hero = now?.ok ? (((await now.json()) as SiteBody).site?.hero_config as Record<string, unknown> | null) ?? {} : {};
          const patch = await fetch(`/api/${plural}/${orgId}/site`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...hero, action: 'set_hero', imagePath: upBody.path }),
          }).catch(() => null);
          stored = !!patch?.ok;
        }
        if (!stored) missed.push('cover photo');
      }
      if (missed.length > 0) showError('Website', `Your site is saved, but the ${missed.join(' and the ')} did not upload. Open Edit site to try again.`);
      else showNotice('Website', existing ? 'Saved to your draft' : 'Your site is ready. Preview it, then take it live.');
      router.push(`${consoleHref}#website`);
    } catch {
      showError('Website', 'Could not set up the site');
    } finally {
      setSaving(false);
    }
  };

  // ── States before the steps ───────────────────────────────────────────────
  if (!initialAuthCheckComplete || (user && validSide && load === 'loading')) {
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="flex items-center justify-center py-20">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand" />
        </div>
      </div>
    );
  }

  if (!user || !validSide || load !== 'ready' || !ready) {
    const failed = !!user && validSide && load === 'error';
    const soon = !!user && validSide && load === 'ready' && !ready;
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="mx-auto max-w-md px-4 py-20 text-center" data-setup-state={soon ? 'soon' : load}>
          <h1 className="mb-3 text-2xl font-bold text-primary">{failed ? 'The setup could not load' : soon ? 'Golf first' : 'Managers only'}</h1>
          <p className="mb-6 text-sm text-tertiary">
            {failed
              ? 'Nothing was changed. Try again in a moment.'
              : soon
                ? 'This setup is ready for golf. Your sport keeps the Website section in the console until its own setup is built.'
                : 'Setting up the site is for the organization’s owner, managers and website staff.'}
          </p>
          {failed && (
            <button
              type="button"
              onClick={() => {
                setLoad('loading');
                setReloadKey(k => k + 1);
              }}
              className="mb-3 inline-flex min-h-[44px] items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white"
            >
              Try again
            </button>
          )}
          <Link href={user ? `${consoleHref}#website` : '/'} className="block text-sm font-medium text-brand-fg">
            {user ? 'Back to the console' : 'Sign in'}
          </Link>
        </div>
      </div>
    );
  }

  const dismissNotice = () => {
    try {
      window.localStorage.setItem(noticeKey(orgId), '1');
    } catch {
      // The notice is a courtesy; without storage it shows again next time.
    }
    setNotice(false);
  };

  if (notice) {
    return (
      <div className="flex min-h-[calc(100vh-var(--ea-tabbar-h,0px))] flex-col bg-canvas" data-setup-notice="">
        <AppHeader showSearch={false} />
        <div className="flex flex-1 flex-col gap-6 px-6 pb-6 pt-3">
          <button type="button" aria-label="Close" onClick={() => router.push(`${consoleHref}#website`)} className="ea-icon-btn h-11 w-11 rounded-lg border border-border-strong text-primary">
            <FaIcon icon={faXmark} />
          </button>
          <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
            <span className="flex h-[120px] w-[120px] items-center justify-center rounded-full border-2 border-amber-400 text-amber-500">
              <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="4" y="5" width="16" height="11" rx="1.5" />
                <path d="M2 19h20" />
              </svg>
            </span>
            <h1 className="text-[32px] font-bold leading-tight text-primary">Best on a bigger screen</h1>
            <p className="max-w-xs text-base text-tertiary">Build your site on a laptop, desktop or tablet. It is harder on a phone.</p>
          </div>
          <button
            type="button"
            onClick={() => void copy(window.location.href, 'Link copied. Open it on a bigger screen.')}
            className="ea-interactive min-h-[56px] rounded-lg bg-brand text-base font-bold text-white"
            data-setup-notice-copy=""
          >
            Copy the link
          </button>
          <button type="button" onClick={dismissNotice} className="min-h-[48px] text-base font-semibold text-brand-fg" data-setup-notice-continue="">
            Continue on my phone
          </button>
        </div>
      </div>
    );
  }

  // ── The steps ─────────────────────────────────────────────────────────────
  const stepId = SETUP_STEPS[step];
  const last = step === SETUP_STEPS.length - 1;
  const pageCount = setupPageCount(sections, state);
  const onCount = sections.filter(s => state[s.id]).length + 1;
  const typeTiles: { id: string; label: string; mine: boolean }[] = [
    { id: 'club', label: 'Club', mine: side === 'club' },
    { id: 'league', label: 'League', mine: side === 'league' },
    { id: 'group', label: 'Group', mine: false },
    { id: 'event', label: 'Event', mine: false },
  ];
  const sports = getAllSports();
  const me = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.full_name || 'You';

  const preview = (
    <SetupPreview
      host={host}
      slug={slug}
      name={name}
      main={main}
      second={second}
      appearance={appearance}
      logoUrl={logo?.url ?? null}
      coverUrl={cover?.url ?? null}
      sections={sections}
      state={state}
      tree={stepId === 'sections'}
      pageCount={pageCount}
    />
  );

  return (
    <div className="min-h-screen bg-canvas" data-site-setup={existing ? 'edit' : 'new'}>
      <AppHeader showSearch={false} />
      <div className="mx-auto flex w-full max-w-[1440px] flex-col lg:flex-row">
        <div className="flex w-full shrink-0 flex-col gap-6 px-4 py-6 sm:px-6 lg:min-h-[calc(100vh-4rem)] lg:w-[600px] lg:border-r lg:border-border lg:px-10">
          <nav aria-label="Setup steps" className="grid grid-cols-5 gap-1.5">
            {SETUP_STEPS.map((id, i) => {
              const on = i === step;
              const done = i < step;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={on ? 'step' : undefined}
                  onClick={() => setStep(i)}
                  className={`ea-interactive flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-1.5 text-xs font-semibold ${on ? TILE_ON : 'border-border text-tertiary'}`}
                  data-setup-step={id}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                      done ? 'bg-emerald-500 text-white' : on ? 'bg-brand text-white' : 'bg-surface-sunken text-tertiary'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="hidden min-[480px]:inline">{SETUP_STEP_LABEL[id]}</span>
                </button>
              );
            })}
          </nav>

          {stepId === 'sport' && (
            <div className="flex flex-col gap-6" data-setup-panel="sport">
              <h1 className="text-[32px] font-bold leading-tight text-primary">Pick your sport</h1>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {sports.map(s => {
                  const mine = s.sport_key === sportKey;
                  const open = setupReadyFor(s.sport_key);
                  return (
                    <button
                      key={s.sport_key}
                      type="button"
                      disabled={!mine}
                      aria-pressed={mine}
                      className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 text-sm font-semibold ${mine ? TILE_ON : 'border-border text-tertiary opacity-70'}`}
                      data-setup-sport={s.sport_key}
                    >
                      {s.display_name}
                      {!open && <span className="text-[12px] font-medium uppercase tracking-widest">Soon</span>}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col gap-3">
                <span className={LABEL}>Type</span>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {typeTiles.map(t => (
                    <button key={t.id} type="button" disabled={!t.mine} aria-pressed={t.mine} className={`${TILE} ${t.mine ? TILE_ON : `${TILE_OFF} opacity-60`}`} data-setup-type={t.id}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-3">
                <span className={LABEL}>Design</span>
                <div className="grid grid-cols-2 gap-3">
                  <div className={`flex flex-col gap-2 rounded-lg border p-2 ${TILE_ON}`} data-setup-design="">
                    <span aria-hidden="true" className="flex h-[76px] flex-col gap-1 rounded-lg bg-surface-sunken p-2">
                      <span className="h-[34%] rounded" style={{ backgroundColor: second }} />
                      <span className="h-[10%] rounded" style={{ backgroundColor: main }} />
                      <span className="flex-1 rounded bg-border" />
                    </span>
                    <span className="px-1 text-sm font-semibold">{SETUP_DESIGN_NAME[sportKey ?? ''] ?? 'Classic'}</span>
                  </div>
                  <div className="flex min-h-[112px] items-center justify-center rounded-lg border border-dashed border-border-strong text-sm font-semibold text-tertiary">More designs soon</div>
                </div>
              </div>
            </div>
          )}

          {stepId === 'address' && (
            <div className="flex flex-col gap-6" data-setup-panel="address">
              <h1 className="text-[32px] font-bold leading-tight text-primary">Name and web address</h1>
              <div className="flex flex-col gap-2">
                <label htmlFor="setup-name" className={LABEL}>Name</label>
                <input id="setup-name" className={INPUT} value={name} maxLength={40} onChange={e => setName(e.target.value)} />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="setup-address" className={LABEL}>Web address</label>
                <div className="flex min-h-[56px] flex-wrap items-center gap-x-1 rounded-lg border border-border-strong bg-surface py-1 pl-4 pr-2">
                  <span className="text-base font-semibold text-tertiary">{host}/</span>
                  <input
                    id="setup-address"
                    value={slug}
                    readOnly={!editingAddress}
                    onChange={e => onSlug(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="min-h-[44px] min-w-[8ch] flex-1 bg-transparent text-base font-bold text-primary outline-none"
                  />
                  <span
                    role="status"
                    className={`flex items-center gap-2 px-2 text-sm font-bold ${addressStatus.tone === 'free' ? 'text-emerald-600' : addressStatus.tone === 'bad' ? 'text-red-600' : 'text-tertiary'}`}
                    data-setup-address-status={addressStatus.tone}
                  >
                    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${addressStatus.tone === 'free' ? 'bg-emerald-500' : addressStatus.tone === 'bad' ? 'bg-red-500' : 'bg-gray-400'}`} />
                    {addressStatus.text}
                  </span>
                </div>
                {addressReason && <p className="text-sm text-amber-700 dark:text-amber-300">{addressReason}</p>}
                {existing && isOwner && !changing && (
                  <button
                    type="button"
                    onClick={() => void startChange()}
                    className="ea-interactive min-h-[44px] self-start rounded-lg border border-border-strong px-4 text-sm font-semibold text-secondary"
                    data-setup-address-change=""
                  >
                    Change address
                  </button>
                )}
                {existing && changing && (
                  <div className="flex flex-col gap-3" data-setup-address-changing="">
                    <p className="text-sm text-secondary">
                      The address changes as soon as you press the button. Your old address, {host}/{existing.subdomain}, keeps working: it forwards to the new one and is kept for you for 12 months.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void changeAddress()}
                        disabled={changeBusy || slug === existing.subdomain || addressStatus.tone !== 'free'}
                        className="ea-interactive min-h-[44px] rounded-lg bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50"
                        data-setup-address-apply=""
                      >
                        {changeBusy ? 'Changing' : 'Use this address'}
                      </button>
                      <button
                        type="button"
                        onClick={stopChange}
                        disabled={changeBusy}
                        className="ea-interactive min-h-[44px] rounded-lg border border-border-strong px-4 text-sm font-semibold text-secondary"
                        data-setup-address-keep=""
                      >
                        Keep my address
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {editingAddress && ideas.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className={LABEL}>Ideas</span>
                  <div className="flex flex-wrap gap-2">
                    {ideas.map(i => (
                      <button
                        key={i.slug}
                        type="button"
                        disabled={!i.available}
                        aria-pressed={slug === i.slug}
                        onClick={() => {
                          setSlug(i.slug);
                          setCheck({ slug: i.slug, availability: 'available', verdict: 'ok' });
                          setChecking(false);
                          checkSeq.current++;
                        }}
                        className={`ea-interactive min-h-[44px] rounded-full border px-4 text-sm font-semibold disabled:line-through disabled:opacity-50 ${slug === i.slug ? TILE_ON : TILE_OFF}`}
                        data-setup-idea={i.slug}
                      >
                        {i.slug}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {stepId === 'look' && (
            <div className="flex flex-col gap-6" data-setup-panel="look">
              <h1 className="text-[32px] font-bold leading-tight text-primary">Make it yours</h1>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3">
                  {logo ? (
                    <span aria-hidden="true" className="h-12 w-12 shrink-0 rounded-lg bg-cover bg-center" style={{ backgroundImage: `url(${logo.url})` }} />
                  ) : (
                    <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg font-serif text-base font-bold text-white" style={{ backgroundColor: main }}>
                      {monogramOf(name)}
                    </span>
                  )}
                  <span className="flex-1 text-sm font-semibold text-primary">Logo</span>
                  <button type="button" className={GHOST} onClick={() => logoInput.current?.click()}>{logo ? 'Change' : 'Upload'}</button>
                  <input ref={logoInput} type="file" accept="image/*" className="hidden" aria-label="Logo picture" onChange={e => { pick('logo', e.target.files?.[0]); e.target.value = ''; }} />
                </div>
                <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3">
                  {cover ? (
                    <span aria-hidden="true" className="h-12 w-16 shrink-0 rounded-lg bg-cover bg-center" style={{ backgroundImage: `url(${cover.url})` }} />
                  ) : (
                    <span aria-hidden="true" className="flex h-12 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-border-strong text-tertiary">
                      <FaIcon icon={faImage} />
                    </span>
                  )}
                  <span className="flex-1 text-sm font-semibold text-primary">Cover photo</span>
                  <button type="button" className={GHOST} onClick={() => coverInput.current?.click()}>{cover ? 'Change' : 'Upload'}</button>
                  <input ref={coverInput} type="file" accept="image/*" className="hidden" aria-label="Cover photo" onChange={e => { pick('cover', e.target.files?.[0]); e.target.value = ''; }} />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <span className={LABEL}>Main colour</span>
                <Swatches list={SETUP_MAIN_COLOURS} value={main} onPick={setMain} hook="main" />
              </div>
              <div className="flex flex-col gap-2">
                <span className={LABEL}>Second colour</span>
                <Swatches list={SETUP_SECOND_COLOURS} value={second} onPick={setSecond} hook="second" />
              </div>
              <div className="flex flex-col gap-2">
                <span className={LABEL}>Background</span>
                <div className="grid grid-cols-2 gap-3 sm:max-w-xs">
                  {(['dark', 'light'] as const).map(a => (
                    <button key={a} type="button" aria-pressed={appearance === a} onClick={() => setAppearance(a)} className={`${TILE} ${appearance === a ? TILE_ON : TILE_OFF}`} data-setup-ground={a}>
                      {a === 'dark' ? 'Dark' : 'Light'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {stepId === 'sections' && (
            <div className="flex flex-col gap-3" data-setup-panel="sections">
              <div className="flex items-end justify-between gap-3">
                <h1 className="text-[32px] font-bold leading-tight text-primary">What goes on your site?</h1>
                <span className="shrink-0 text-sm font-bold text-amber-600 dark:text-amber-400" data-setup-on-count="">{onCount} on</span>
              </div>
              <div className="overflow-hidden rounded-lg border border-border bg-surface">
                <div className="flex min-h-[48px] items-center gap-3 px-4 text-base font-semibold text-primary">
                  <span className="flex-1">Home</span>
                  <span className="text-xs text-tertiary">Always on</span>
                </div>
                {sections.map(s => (
                  <div key={s.id} className="flex min-h-[52px] items-center gap-3 border-t border-border px-4" data-setup-section={s.id}>
                    <span className={`min-w-0 flex-1 truncate text-base font-semibold ${state[s.id] ? 'text-primary' : 'text-tertiary'}`}>{s.label}</span>
                    <span className="shrink-0 text-xs text-tertiary">{sectionPagesLabel(s)}</span>
                    <GoldSwitch on={state[s.id]} label={s.label} hook={s.id} onChange={() => setState(prev => ({ ...prev, [s.id as SetupSectionId]: !prev[s.id] }))} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {stepId === 'admin' && (
            <div className="flex flex-col gap-6" data-setup-panel="admin">
              <h1 className="text-[32px] font-bold leading-tight text-primary">Who runs it?</h1>
              <div className="flex flex-col gap-2">
                <span className={LABEL}>Admins</span>
                <div className="flex items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3">
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-bold text-brand-fg">{monogramOf(me)}</span>
                  <span className="min-w-0 flex-1 truncate text-base font-semibold text-primary">{me}</span>
                  <span className="text-xs text-tertiary">{isOwner ? 'Owner' : 'Manager'}</span>
                </div>
                {invites.map(i => (
                  <div key={i.email} className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3" data-setup-invite={i.email}>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">{i.email}</span>
                    <span className="text-xs text-tertiary">{i.emailSent ? 'Invite sent' : 'Invite ready'}</span>
                    {!i.emailSent && (
                      <button type="button" className={GHOST} onClick={() => void copy(i.inviteUrl, 'Invite link copied')}>Copy link</button>
                    )}
                  </div>
                ))}
                {isOwner && (
                  <form
                    className="flex gap-2"
                    onSubmit={e => {
                      e.preventDefault();
                      void addAdmin();
                    }}
                  >
                    <label htmlFor="setup-admin-email" className="sr-only">Admin email</label>
                    <input id="setup-admin-email" type="email" className={INPUT} placeholder="Email" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} />
                    <button type="submit" className={GHOST} disabled={inviting || !adminEmail.trim()} data-setup-add-admin="">{inviting ? 'Adding' : 'Add admin'}</button>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* One preview in the page: under its button here, or beside the steps from 1024 px. */}
          {!isDesktop && (
          <div>
            <button type="button" className={`${GHOST} w-full`} aria-expanded={showPreview} onClick={() => setShowPreview(v => !v)} data-setup-preview-toggle="">
              {showPreview ? 'Hide preview' : 'Preview'}
            </button>
            {showPreview && <div className="mt-3">{preview}</div>}
          </div>
          )}

          <div className="mt-auto flex gap-3">
            {step > 0 && (
              <button type="button" onClick={() => setStep(s => s - 1)} className="ea-interactive min-h-[52px] rounded-lg border border-border-strong px-6 text-base font-semibold text-primary" data-setup-back="">
                Back
              </button>
            )}
            {!last ? (
              <button type="button" onClick={() => setStep(s => s + 1)} className="ea-interactive min-h-[52px] flex-1 rounded-lg bg-brand text-base font-bold text-white" data-setup-next="">
                Next
              </button>
            ) : (
              <button type="button" onClick={() => void finish()} disabled={saving} className="ea-interactive min-h-[52px] flex-1 rounded-lg bg-brand text-base font-bold text-white disabled:opacity-60" data-setup-finish="">
                {saving ? 'Saving' : existing ? 'Save' : 'Create my site'}
              </button>
            )}
          </div>
          {last && !addressOk && <p className="text-sm text-amber-700 dark:text-amber-300" data-setup-refusal="">Pick a free web address on step 2 first.</p>}
        </div>

        {isDesktop && <div className="min-w-0 flex-1 bg-surface-sunken p-8">{preview}</div>}
      </div>
    </div>
  );
}
