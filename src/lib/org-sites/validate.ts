/**
 * Org sites (155) — the PURE validation half (node-only vitest; no
 * framework or Supabase imports; the structure/validate.ts pattern).
 *
 * The subdomain is a DNS LABEL: [a-z0-9-], 3–63, no edge hyphens —
 * deliberately STRICTER than is_valid_handle (006 allows '.' and '_',
 * both illegal in DNS). slugifyOrgName is the minting half: org name →
 * candidate label; collision/reserved handling is the server lib's job.
 */

import { z } from 'zod';
import { TEMPLATE_IDS } from './templates';
import { GALLERY_ENTRY_IDS, GALLERY_MODES } from '@/lib/site-builder/gallery-ids';
import { SAMPLE_MEDIA_URI_RE } from '@/lib/media/org-site-media';
import { CONTACT_FIELD_ORDER, SPONSOR_TIERS, type ContactFieldKey, type SponsorTier } from '@/lib/site-builder/display';
import type { OrgKind } from '@/lib/orgs/org-ref';

export { isMissingTableError } from '@/lib/orgs/validate';

export const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
export const SUBDOMAIN_MIN = 3;
export const SUBDOMAIN_MAX = 63;

export function isValidSubdomain(value: string): boolean {
  return (
    value.length >= SUBDOMAIN_MIN &&
    value.length <= SUBDOMAIN_MAX &&
    SUBDOMAIN_RE.test(value)
  );
}

/** Org name → DNS-label candidate: lowercase, non-alphanumerics collapse
 *  to single hyphens, edges trimmed, padded to the 3-char floor. */
export function slugifyOrgName(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SUBDOMAIN_MAX);
  const trimmed = base.replace(/-+$/g, '');
  if (trimmed.length >= SUBDOMAIN_MIN) return trimmed;
  return (trimmed + '-site').slice(0, SUBDOMAIN_MAX).replace(/^-+/, 'org-');
}

/** The nine module keys, in default render order. Page slugs must never
 *  collide with these (the /org/{slug}/{page} route shadow rule). */
export const MODULE_KEYS = [
  'hero',
  'standings',
  'schedule',
  'teams',
  'staff',
  'venues',
  'affiliations',
  'sponsors',
  'contact',
  'news', // phase 3.5 (mig 156 widens the DB CHECK; pre-156 code degrades)
  'gallery', // phase 4 R5 (mig 160; consent-gated contest media)
  'register', // phase 5 R5 (mig 164; the registration CTA card)
  'courses', // phase 6b A2 (mig 169; the golf club's linked catalog courses)
  'divisions', // phase 6b B3 (mig 169 admitted it; teams grouped by division)
  'leaders', // phase 6b B3 (stat leaders from contest_stat_lines)
  'documents', // phase 6b B3 (PDFs in org-media + external links)
  'members', // Onboarding v2 R5 (mig 179; the zero-admin members table from posted rounds)
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

/** Keys newer than the 155 base CHECK, NEWEST LAST — siteCreatePOST's
 *  pre-migration 23514 retry strips them from the end until the insert
 *  fits the database it's talking to. */
export const POST_155_MODULE_KEYS = ['news', 'gallery', 'register', 'courses', 'divisions', 'leaders', 'documents', 'members'] as const;

/** Every module except hero can be toggled from the console (hero is the
 *  site's identity — excluded at the SCHEMA level, not just the UI). */
export const TOGGLEABLE_MODULE_KEYS = [
  'standings',
  'schedule',
  'teams',
  'staff',
  'venues',
  'affiliations',
  'sponsors',
  'contact',
  'news',
  'gallery',
  'register',
  'courses',
  'divisions',
  'leaders',
  'documents',
  'members',
] as const;
export type ToggleableModuleKey = (typeof TOGGLEABLE_MODULE_KEYS)[number];

// ── Branding primitives (phase 3 R3) ────────────────────────────────────────

export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

/** https-only external link, ≤200 chars. Pure (URL ctor), node-testable. */
export const httpsUrl = z
  .string()
  .trim()
  .max(200)
  .refine(v => {
    try {
      return new URL(v).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be an https:// link');

/** WCAG relative luminance of #rrggbb (0 = black, 1 = white). */
export function hexLuminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** The hero renders white text on the accent. L ≤ 0.30 guarantees the
 *  gradient's LIGHT end keeps ≥3:1 against white — WCAG AA for large
 *  text, which the hero h1 is. (R5 tightened this from 0.55, which was
 *  only a readability floor; the violet-500 default sits at L ≈ 0.198,
 *  i.e. 4.23:1 — the exact ratio a pre-launch WCAG audit once failed
 *  white-on-violet at, so the default clears its own bar with room.) */
export const ACCENT_MAX_LUMINANCE = 0.3;

/** #rrggbb → its darker companion (each channel ×0.85) — the gradient end
 *  and link color when a site sets a single accent. */
export function deriveStrongAccent(hex: string): string {
  const part = (i: number) =>
    Math.round(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * 0.85)
      .toString(16)
      .padStart(2, '0');
  return `#${part(0)}${part(1)}${part(2)}`;
}

/** Defensive render-side parse: unknown jsonb → validated accent or null.
 *  The strict hex check here is the inline-style injection defense — raw
 *  theme_token_set must never reach a style attribute. Never throws. */
export function parseThemeAccent(themeTokenSet: unknown): string | null {
  if (!themeTokenSet || typeof themeTokenSet !== 'object') return null;
  const accent = (themeTokenSet as Record<string, unknown>).accent;
  return typeof accent === 'string' && HEX_COLOR_RE.test(accent)
    ? accent.toLowerCase()
    : null;
}

// ── Brand tokens (phase 6b B1) ──────────────────────────────────────────────
// The masterplan's token set, bounded for a site that loads no per-site
// fonts: accent (+ an explicit strong companion), a surface tint, a
// typeface pair of CSS STACKS, and a wordmark. `text`/`primary`/
// `secondary` are deliberately absent — a user-set text colour is a
// contrast liability on either theme, and the primaries collapse into the
// accents. (Sites were LIGHT-ONLY until Oct 1 2026; `appearance` below is
// how one stays that way.)

/** 'sans' | 'serif' are CSS stacks (zero payload); the rest are self-hosted
 *  OFL heading faces a site loads only when it picks one (Site Builder
 *  phase 7 — `src/lib/org-sites/theme.ts` owns the files and the CSS). */
export const THEME_TYPEFACES = ['sans', 'serif', 'oswald', 'lora', 'playfair', 'nunito', 'space'] as const;
export type ThemeTypeface = (typeof THEME_TYPEFACES)[number];
export const THEME_SURFACES = ['plain', 'tinted'] as const;
export type ThemeSurface = (typeof THEME_SURFACES)[number];
export const WORDMARK_MAX = 40;
/** Phase 7 — the template's render decisions, now tokens too. Absent = the
 *  template's (effectiveSpec); a token overrides it. */
// Sports-team website program, L1 (Sep 27 2026): 'pro' — a two-tier
// sports header (a thin accent strip over a large logo band); `width` —
// the page column, standard (56rem, today's) or wide (76rem).
export const THEME_HEADERS = ['bar', 'band', 'pro'] as const;
export const THEME_HEROES = ['card', 'bleed'] as const;
export const THEME_DENSITIES = ['comfortable', 'compact'] as const;
export const THEME_TEAMS = ['chips', 'tiles'] as const;
export const THEME_WIDTHS = ['standard', 'wide'] as const;
export const THEME_DESIGN_KEYS = ['header', 'hero', 'density', 'teams', 'width'] as const;
/** A site's FIXED look (Oct 1 2026). Absent = follow the visitor: their Edge
 *  Athlete theme on this device, else the default schedule by their clock.
 *  A colour decision like the accent — not a template design key, so it
 *  survives a template change and a gallery pick. */
export const THEME_APPEARANCES = ['light', 'dark'] as const;
export type ThemeAppearance = (typeof THEME_APPEARANCES)[number];

export interface ThemeTokens {
  /** Program 2, C (Sep 11 2026): the chosen site icon — an org-media/{siteId}/ image; null = the logo, else the generated favicon. */
  iconPath: string | null;
  accent: string | null;
  /** The gradient end / link colour; null = deriveStrongAccent(accent). */
  accentStrong: string | null;
  /** The setup's second colour (Dec 19 2026): the cover area and the header
   *  band. null = they keep the accent pair. Buttons and links never read it. */
  second: string | null;
  surface: ThemeSurface;
  typeface: ThemeTypeface;
  /** Replaces the org name in the header + hero h1 only (never <title>). */
  wordmark: string | null;
  /** Phase 7 design overrides — null = the template decides. */
  header: (typeof THEME_HEADERS)[number] | null;
  hero: (typeof THEME_HEROES)[number] | null;
  density: (typeof THEME_DENSITIES)[number] | null;
  teams: (typeof THEME_TEAMS)[number] | null;
  width: (typeof THEME_WIDTHS)[number] | null;
  /** null = follow the visitor; 'light' | 'dark' = the site's fixed look. */
  appearance: ThemeAppearance | null;
}

/** Defensive render-side parse of the whole token set — every key is
 *  re-validated independently (the strict hex check is the inline-style
 *  injection defense; enums fall back to their defaults). Never throws. */
export function parseThemeTokens(themeTokenSet: unknown): ThemeTokens {
  const raw =
    themeTokenSet && typeof themeTokenSet === 'object'
      ? (themeTokenSet as Record<string, unknown>)
      : {};
  const hex = (v: unknown): string | null =>
    typeof v === 'string' && HEX_COLOR_RE.test(v) ? v.toLowerCase() : null;
  const wordmark =
    typeof raw.wordmark === 'string' && raw.wordmark.trim()
      ? raw.wordmark.trim().slice(0, WORDMARK_MAX)
      : null;
  const pick = <T extends string>(list: readonly T[], v: unknown): T | null =>
    typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null;
  return {
    iconPath: typeof raw.iconPath === 'string' && ORG_IMAGE_PATH_RE.test(raw.iconPath) ? raw.iconPath : null,
    accent: hex(raw.accent),
    accentStrong: hex(raw.accentStrong),
    second: hex(raw.second),
    surface: pick(THEME_SURFACES, raw.surface) ?? 'plain',
    typeface: pick(THEME_TYPEFACES, raw.typeface) ?? 'sans',
    wordmark,
    header: pick(THEME_HEADERS, raw.header),
    hero: pick(THEME_HEROES, raw.hero),
    density: pick(THEME_DENSITIES, raw.density),
    teams: pick(THEME_TEAMS, raw.teams),
    width: pick(THEME_WIDTHS, raw.width),
    appearance: pick(THEME_APPEARANCES, raw.appearance),
  };
}

/** The strong accent a site actually renders with (explicit token, else
 *  the derived companion of the accent, else the violet default). */
export function resolveAccentPair(tokens: ThemeTokens): { accent: string; strong: string } {
  const accent = tokens.accent ?? '#8b5cf6';
  const strong = tokens.accentStrong ?? (tokens.accent ? deriveStrongAccent(tokens.accent) : '#7c3aed');
  return { accent, strong };
}

// ── Nav config (phase 6b B1 — nav_config comes alive) ───────────────────────
// `[{ key, label? }]` in DISPLAY ORDER over the toggleable modules. The
// server mirrors the order into org_site_modules.sort_order (per-row
// UPDATE, never upsert), so the home sections and the nav strip follow
// the same order; labels override MODULE_TITLES on the nav and the
// section headings. Unknown keys are dropped at render.

export const NAV_LABEL_MAX = 24;
export const PAGE_SLUG_MAX = 80;
// Program 2, C (Sep 11 2026): SEO + footer bounds (the parsers live at the end of the file).
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;
export const FOOTER_TEXT_MAX = 200;
export const FOOTER_LINKS_MAX = 6;
/** L3 (Sep 27 2026): where the sponsors' logos run as a site-wide strip —
 *  nowhere (today), above the footer, or under the header. */
export const FOOTER_SPONSOR_BARS = ['off', 'footer', 'header'] as const;
export type FooterSponsorBar = (typeof FOOTER_SPONSOR_BARS)[number];
export const FOOTER_LINK_LABEL_MAX = 40;

/** Program 2, B (Sep 11 2026): a custom page's place in the header rides
 *  nav_config as `{ key: 'page:<uuid>' }`. Module readers keep `order`
 *  (module keys only, as ever); the header reads `entries`, the FULL list. */
export const NAV_PAGE_PREFIX = 'page:';
const PAGE_NAV_KEY_RE = /^page:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isPageNavKey(key: string): boolean {
  return PAGE_NAV_KEY_RE.test(key);
}
export function pageNavKey(pageId: string): string {
  return `${NAV_PAGE_PREFIX}${pageId}`;
}

export interface NavConfig {
  /** Module keys in display order (valid, deduped). */
  order: string[];
  labels: Record<string, string>;
  /** Module keys AND page keys (`page:<uuid>`) in display order — the header's list. */
  entries: string[];
}

export function parseNavConfig(navConfig: unknown): NavConfig {
  const order: string[] = [];
  const labels: Record<string, string> = {};
  const entries: string[] = [];
  if (!Array.isArray(navConfig)) return { order, labels, entries };
  for (const item of navConfig) {
    if (!item || typeof item !== 'object') continue;
    const key = (item as Record<string, unknown>).key;
    if (typeof key !== 'string') continue;
    if (isPageNavKey(key)) {
      if (!entries.includes(key)) entries.push(key);
      continue;
    }
    if (!(MODULE_KEYS as readonly string[]).includes(key)) continue;
    if (order.includes(key)) continue;
    order.push(key);
    entries.push(key);
    const label = (item as Record<string, unknown>).label;
    if (typeof label === 'string' && label.trim()) labels[key] = label.trim().slice(0, NAV_LABEL_MAX);
  }
  return { order, labels, entries };
}

/** Phase 6c G3 — Tom's principle 1: a CLUB page and a LEAGUE page answer
 *  different questions on different clocks, so their default module ORDER
 *  differs. A club leads with where you play (courses) and who runs
 *  leagues there; a league leads with the table and the schedule. Every
 *  MODULE_KEY appears exactly once per side (a test pins it). Managers
 *  still reorder freely (set_nav) and can come back here (reset_order). */
export const DEFAULT_MODULE_ORDER: Record<OrgKind, readonly ModuleKey[]> = {
  club: [
    'hero', 'courses', 'affiliations', 'schedule', 'standings', 'news', 'register',
    'teams', 'divisions', 'leaders', 'members', 'gallery', 'venues', 'staff', 'documents',
    'sponsors', 'contact',
  ],
  league: [
    'hero', 'standings', 'schedule', 'teams', 'divisions', 'affiliations', 'news',
    'register', 'leaders', 'members', 'gallery', 'venues', 'courses', 'staff', 'documents',
    'sponsors', 'contact',
  ],
};

/** Phase 7 C3 — the PGA shape (Tom): a GOLF org's page reads like a tour
 *  site — season standings, leaders, the week's play, news and media
 *  first; where you play, registration and the org's structure after.
 *  Keyed off the org's sport (clubs.primary_sport / leagues.sport_key —
 *  a golf club is NOT course-specific, so `courses` is a supporting
 *  section, not the lead). Chosen at site creation and by reset_order;
 *  managers still reorder freely. Every MODULE_KEY exactly once (pinned). */
export const GOLF_MODULE_ORDER: Record<OrgKind, readonly ModuleKey[]> = {
  club: [
    'hero', 'standings', 'leaders', 'schedule', 'members', 'news', 'gallery', 'courses',
    'register', 'affiliations', 'venues', 'teams', 'divisions', 'staff',
    'sponsors', 'documents', 'contact',
  ],
  league: [
    'hero', 'standings', 'leaders', 'schedule', 'members', 'news', 'gallery', 'register',
    'courses', 'affiliations', 'venues', 'teams', 'divisions', 'staff',
    'sponsors', 'documents', 'contact',
  ],
};

/** The recommended order for an org: its sport's shape when it has one. */
export function defaultModuleOrder(
  side: OrgKind,
  sportKey?: string | null
): readonly ModuleKey[] {
  return sportKey === 'golf' ? GOLF_MODULE_ORDER[side] : DEFAULT_MODULE_ORDER[side];
}

/** The golf site's stock tagline — seeded into hero_config at creation
 *  (editable via set_hero) and the render fallback for golf sites made
 *  before C3. */
export const GOLF_TAGLINE = "Standings, leaderboards and the week's play — live.";

/** Side-aware default titles: the affiliations module reads "Leagues" on a
 *  club site and "Clubs" on a league site (the relationship seen from
 *  that page). Nav labels still override. */
const SIDE_TITLES: Record<OrgKind, Partial<Record<string, string>>> = {
  club: { affiliations: 'Leagues' },
  league: { affiliations: 'Clubs' },
};

/** Sport-aware default titles (C3): golf speaks tour — a season table, a
 *  leaders board, rounds rather than games. Above the side titles, below
 *  the nav labels. */
const SPORT_TITLES: Record<string, Partial<Record<string, string>>> = {
  golf: { standings: 'Season standings', leaders: 'Leaders', schedule: 'Rounds & events' },
};

/** The visible name of a module on the public site. */
export function moduleLabel(
  key: string,
  nav: NavConfig,
  side?: OrgKind,
  sportKey?: string | null
): string {
  return (
    nav.labels[key] ??
    (sportKey ? SPORT_TITLES[sportKey]?.[key] : undefined) ??
    (side ? SIDE_TITLES[side][key] : undefined) ??
    MODULE_TITLES[key] ??
    key
  );
}

export interface PublicHero {
  headline: string;
  tagline: string;
  /** Phase 6e S1 — a golf club's front door: a photo (a site asset), one
   *  loud button ("Book a tee time"), and a notice ("Cart path only")
   *  that every page carries until a date. */
  imagePath?: string;
  imageAlt?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  notice?: string;
  noticeUntil?: string;
  /** L4 (Sep 27 2026): the band's tone — absent = 'warning' (today's amber). */
  noticeTone?: Exclude<HeroNoticeTone, 'warning'>;
  /** L4: an https "More" link on the band (a rain-out page, the schedule). */
  noticeHref?: string;
}

/** L4: the notice band's tones — the FIRST is today's amber (the default). */
export const HERO_NOTICE_TONES = ['warning', 'info', 'alert'] as const;
export type HeroNoticeTone = (typeof HERO_NOTICE_TONES)[number];

export const HERO_CTA_LABEL_MAX = 24;
export const HERO_NOTICE_MAX = 200;
export const HERO_IMAGE_ALT_MAX = 200;
/** YYYY-MM-DD (a DATE, compared as a string — no timezone). */
export const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Defensive render-side parse: unknown hero_config jsonb → strings
 *  ('' = use the default). Every S1 key is re-validated at render (the
 *  inline-attribute defense — never interpolate the raw jsonb); the CTA
 *  needs BOTH a label and an https URL or neither shows. Never throws. */
export function parseHeroConfig(config: unknown): PublicHero {
  const record =
    config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  const out: PublicHero = {
    headline: typeof record.headline === 'string' ? record.headline.slice(0, 80) : '',
    tagline: typeof record.tagline === 'string' ? record.tagline.slice(0, 140) : '',
  };
  if (typeof record.imagePath === 'string' && (ORG_IMAGE_PATH_RE.test(record.imagePath) || SAMPLE_MEDIA_URI_RE.test(record.imagePath))) {
    out.imagePath = record.imagePath;
    if (typeof record.imageAlt === 'string' && record.imageAlt.trim()) {
      out.imageAlt = record.imageAlt.trim().slice(0, HERO_IMAGE_ALT_MAX);
    }
  }
  const ctaLabel =
    typeof record.ctaLabel === 'string' ? record.ctaLabel.trim().slice(0, HERO_CTA_LABEL_MAX) : '';
  const ctaUrl = typeof record.ctaUrl === 'string' ? record.ctaUrl : '';
  if (ctaLabel && httpsUrl.safeParse(ctaUrl).success) {
    out.ctaLabel = ctaLabel;
    out.ctaUrl = ctaUrl;
  }
  const notice = typeof record.notice === 'string' ? record.notice.trim().slice(0, HERO_NOTICE_MAX) : '';
  if (notice) {
    out.notice = notice;
    if (typeof record.noticeUntil === 'string' && ISO_DAY_RE.test(record.noticeUntil)) {
      out.noticeUntil = record.noticeUntil;
    }
    if (record.noticeTone === 'info' || record.noticeTone === 'alert') out.noticeTone = record.noticeTone;
    if (typeof record.noticeHref === 'string' && httpsUrl.safeParse(record.noticeHref).success) out.noticeHref = record.noticeHref;
  }
  return out;
}

/** Is the notice showing today? A notice with no end date shows until a
 *  manager clears it; with one, through that day inclusive. Pure, so the
 *  boundary is testable without a clock. */
export function noticeActive(hero: Pick<PublicHero, 'notice' | 'noticeUntil'>, today: string): boolean {
  if (!hero.notice) return false;
  if (!hero.noticeUntil) return true;
  return today <= hero.noticeUntil;
}

export interface PublicSponsor {
  name: string;
  url?: string;
  logoPath?: string;
  /** Program 3, D2: the fixed ladder (display.ts SPONSOR_TIERS); absent = no tier. */
  tier?: SponsorTier;
}

/** Defensive render-side parse: unknown module config → clamped sponsor
 *  list (names as plain strings, urls re-checked https). Never throws. */
export function parseSponsors(config: unknown): PublicSponsor[] {
  if (!config || typeof config !== 'object') return [];
  const raw = (config as Record<string, unknown>).sponsors;
  if (!Array.isArray(raw)) return [];
  const out: PublicSponsor[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const name = (item as Record<string, unknown>).name;
    if (typeof name !== 'string' || !name.trim()) continue;
    const url = (item as Record<string, unknown>).url;
    const safeUrl =
      typeof url === 'string' && httpsUrl.safeParse(url).success ? url : undefined;
    const logoPath = (item as Record<string, unknown>).logoPath;
    // Program 3 S1: the editor's sample logos are inline SVG data URIs —
    // admitted at RENDER only (the stored shape stays ORG_MEDIA_PATH_RE).
    const safeLogo =
      typeof logoPath === 'string' && (ORG_MEDIA_PATH_RE.test(logoPath) || SAMPLE_MEDIA_URI_RE.test(logoPath))
        ? logoPath
        : undefined;
    const tier = (item as Record<string, unknown>).tier;
    const safeTier = typeof tier === 'string' && (SPONSOR_TIERS as readonly string[]).includes(tier) ? (tier as SponsorTier) : undefined;
    out.push({
      name: name.slice(0, 80),
      ...(safeUrl ? { url: safeUrl } : {}),
      ...(safeLogo ? { logoPath: safeLogo } : {}),
      ...(safeTier ? { tier: safeTier } : {}),
    });
  }
  return out;
}

// ── Documents module (phase 6b B3) ──────────────────────────────────────────
export interface PublicDocument {
  title: string;
  /** A stored PDF under org-media/{siteId}/ — streamed by the org-media route. */
  path?: string;
  /** Or an external https link (policies hosted elsewhere). */
  url?: string;
}

/** Defensive render-side parse of the documents module config. */
export function parseDocuments(config: unknown): PublicDocument[] {
  if (!config || typeof config !== 'object') return [];
  const raw = (config as Record<string, unknown>).documents;
  if (!Array.isArray(raw)) return [];
  const out: PublicDocument[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const title = (item as Record<string, unknown>).title;
    if (typeof title !== 'string' || !title.trim()) continue;
    const path = (item as Record<string, unknown>).path;
    const url = (item as Record<string, unknown>).url;
    const safePath = typeof path === 'string' && ORG_DOCUMENT_PATH_RE.test(path) ? path : undefined;
    const safeUrl =
      !safePath && typeof url === 'string' && httpsUrl.safeParse(url).success ? url : undefined;
    if (!safePath && !safeUrl) continue;
    out.push({
      title: title.trim().slice(0, 80),
      ...(safePath ? { path: safePath } : {}),
      ...(safeUrl ? { url: safeUrl } : {}),
    });
  }
  return out;
}

export interface PublicContact {
  email?: string;
  phone?: string;
  website?: string;
  /** Phase 6e S1 — what a golf club's contact card actually needs. */
  address?: string[];
  hours?: string;
  directionsUrl?: string;
  social?: Partial<Record<SocialNetwork, string>>;
  /** Program 3, H3: the manager's field order (contactRenderOrder fills the rest). */
  order?: ContactFieldKey[];
}

export const SOCIAL_NETWORKS = ['instagram', 'facebook', 'x', 'youtube'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
export const SOCIAL_LABELS: Record<SocialNetwork, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X',
  youtube: 'YouTube',
};
/** A social link must point at THAT network's host (so JSON-LD `sameAs`
 *  stays honest and a manager can't turn "Instagram" into any link). */
export const SOCIAL_HOSTS: Record<SocialNetwork, string[]> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com'],
  x: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
};
export const CONTACT_ADDRESS_LINES = 3;
export const CONTACT_ADDRESS_LINE_MAX = 80;
export const CONTACT_HOURS_MAX = 200;

export function socialHostOk(network: SocialNetwork, url: string): boolean {
  if (!httpsUrl.safeParse(url).success) return false;
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
  return SOCIAL_HOSTS[network].some(h => host === h || host.endsWith(`.${h}`));
}

/** Where "Directions →" goes: an explicit link wins; else a maps search
 *  on the typed address; else nothing. Pure. */
export function directionsHref(contact: Pick<PublicContact, 'address' | 'directionsUrl'>): string | null {
  if (contact.directionsUrl) return contact.directionsUrl;
  const address = (contact.address ?? []).filter(Boolean).join(', ');
  if (!address) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

/** Defensive render-side parse: unknown contact_config → the three
 *  optional fields, each re-validated. The email/phone here are
 *  DELIBERATELY public — manager-entered org contact info. Never throws. */
export function parseContact(config: unknown): PublicContact {
  if (!config || typeof config !== 'object') return {};
  const record = config as Record<string, unknown>;
  const out: PublicContact = {};
  if (typeof record.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(record.email)) {
    out.email = record.email.slice(0, 200);
  }
  if (typeof record.phone === 'string' && record.phone.trim().length >= 3) {
    out.phone = record.phone.trim().slice(0, 40);
  }
  if (typeof record.website === 'string' && httpsUrl.safeParse(record.website).success) {
    out.website = record.website;
  }
  // S1: address lines, hours, directions, socials — each re-validated.
  if (Array.isArray(record.address)) {
    const lines = record.address
      .filter((l): l is string => typeof l === 'string')
      .map(l => l.trim().slice(0, CONTACT_ADDRESS_LINE_MAX))
      .filter(Boolean)
      .slice(0, CONTACT_ADDRESS_LINES);
    if (lines.length) out.address = lines;
  }
  if (typeof record.hours === 'string' && record.hours.trim()) {
    out.hours = record.hours.trim().slice(0, CONTACT_HOURS_MAX);
  }
  if (typeof record.directionsUrl === 'string' && httpsUrl.safeParse(record.directionsUrl).success) {
    out.directionsUrl = record.directionsUrl;
  }
  if (record.social && typeof record.social === 'object') {
    const raw = record.social as Record<string, unknown>;
    const social: Partial<Record<SocialNetwork, string>> = {};
    for (const network of SOCIAL_NETWORKS) {
      const url = raw[network];
      if (typeof url === 'string' && socialHostOk(network, url)) social[network] = url;
    }
    if (Object.keys(social).length) out.social = social;
  }
  if (Array.isArray(record.order)) {
    const order = record.order.filter((k): k is ContactFieldKey => typeof k === 'string' && (CONTACT_FIELD_ORDER as readonly string[]).includes(k));
    if (order.length) out.order = [...new Set(order)];
  }
  return out;
}

/** One filename segment of an org-media asset — the streamer's gate.
 *  (Declared here, above SitePatchSchema, which references the path RE
 *  at module-eval time — TDZ ordering matters.) */
export const ORG_MEDIA_FILE_RE = /^[a-z0-9-]{1,80}\.(jpg|jpeg|png|webp|gif|pdf)$/;
/** A full stored asset path: org-media/{siteId uuid}/{file}. */
export const ORG_MEDIA_PATH_RE =
  /^org-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-z0-9-]{1,80}\.(jpg|jpeg|png|webp|gif|pdf)$/;
/** A stored PDF under the site's asset prefix (B3 documents). */
export const ORG_DOCUMENT_PATH_RE =
  /^org-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-z0-9-]{1,80}\.pdf$/;
/** A stored IMAGE under the site's asset prefix (S1 hero photo, S2
 *  course photos) — ORG_MEDIA_PATH_RE admits pdf; a photo slot must not. */
export const ORG_IMAGE_PATH_RE =
  /^org-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-z0-9-]{1,80}\.(jpg|jpeg|png|webp|gif)$/;

/** Phase 6e S2 — per-course photos ride the `courses` module's config:
 *  `{ photos: { [courseId]: { path, alt?, holes?: { [n]: { path, alt? } } } } }`
 *  (≤40 courses; N6 widened it with per-hole photos, holes 1–18 — a
 *  course entry stands on a course photo OR at least one hole photo). */
export const COURSE_PHOTOS_MAX = 40;
export const HOLE_PHOTO_MAX_HOLE = 18;
const COURSE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export interface PublicHolePhoto {
  path: string;
  alt?: string;
}
export interface PublicCoursePhoto {
  /** The course photo (absent when only hole photos are set). */
  path?: string;
  alt?: string;
  /** N6: hole number (1–18) → photo. */
  holes?: Record<number, PublicHolePhoto>;
}
function parseHolePhoto(raw: unknown): PublicHolePhoto | null {
  if (!raw || typeof raw !== 'object') return null;
  const { path, alt } = raw as { path?: unknown; alt?: unknown };
  if (typeof path !== 'string' || !ORG_IMAGE_PATH_RE.test(path)) return null;
  return {
    path,
    ...(typeof alt === 'string' && alt.trim() ? { alt: alt.trim().slice(0, HERO_IMAGE_ALT_MAX) } : {}),
  };
}
export function parseCoursePhotos(config: unknown): Record<string, PublicCoursePhoto> {
  const out: Record<string, PublicCoursePhoto> = {};
  const photos = (config as { photos?: unknown } | null)?.photos;
  if (!photos || typeof photos !== 'object') return out;
  for (const [courseId, raw] of Object.entries(photos as Record<string, unknown>)) {
    if (Object.keys(out).length >= COURSE_PHOTOS_MAX) break;
    if (!COURSE_ID_RE.test(courseId) || !raw || typeof raw !== 'object') continue;
    const course = parseHolePhoto(raw); // the same {path, alt} shape
    const holesRaw = (raw as { holes?: unknown }).holes;
    const holes: Record<number, PublicHolePhoto> = {};
    if (holesRaw && typeof holesRaw === 'object') {
      for (const [key, hraw] of Object.entries(holesRaw as Record<string, unknown>)) {
        const n = Number(key);
        if (!Number.isInteger(n) || n < 1 || n > HOLE_PHOTO_MAX_HOLE) continue;
        const hole = parseHolePhoto(hraw);
        if (hole) holes[n] = hole;
      }
    }
    if (!course && Object.keys(holes).length === 0) continue;
    out[courseId] = {
      ...(course ?? {}),
      ...(Object.keys(holes).length > 0 ? { holes } : {}),
    };
  }
  return out;
}

const boundedTrimmed = (max: number) => z.string().trim().min(1).max(max);
const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform(v => (v ? v : undefined));

// B5: discriminated on `action` — a typo'd field reports against ONE branch, not a wall of every branch's errors.
export const SitePatchSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['publish', 'unpublish']) }),
  z.object({
    action: z.literal('set_module'),
    moduleKey: z.enum(TOGGLEABLE_MODULE_KEYS),
    enabled: z.boolean(),
  }),
  z
    .object({
      action: z.literal('set_hero'),
      headline: optionalTrimmed(80),
      tagline: optionalTrimmed(140),
      // S1: a site IMAGE asset (server re-asserts THIS site's prefix), the
      // one CTA (label + https URL together or neither), the notice.
      imagePath: z.string().regex(ORG_IMAGE_PATH_RE, 'Not a site image').optional(),
      imageAlt: optionalTrimmed(HERO_IMAGE_ALT_MAX),
      ctaLabel: optionalTrimmed(HERO_CTA_LABEL_MAX),
      ctaUrl: httpsUrl.optional(),
      notice: optionalTrimmed(HERO_NOTICE_MAX),
      noticeUntil: z.string().regex(ISO_DAY_RE, 'YYYY-MM-DD').optional(),
      // L4: the band's tone and an optional "More" link.
      noticeTone: z.enum(HERO_NOTICE_TONES).optional(),
      noticeHref: httpsUrl.optional(),
    })
    .superRefine((val, ctx) => {
      if (!!val.ctaLabel !== !!val.ctaUrl) {
        ctx.addIssue({ code: 'custom', path: ['ctaUrl'], message: 'A button needs both a label and a link' });
      }
    }),
  z.object({
    action: z.literal('set_theme'),
    accent: z
      .string()
      .regex(HEX_COLOR_RE, 'Must be a #rrggbb color')
      .refine(v => hexLuminance(v) <= ACCENT_MAX_LUMINANCE, 'Choose a darker color')
      .nullable(),
    // Phase 6b B1 — the rest of the token set. Every key optional so the
    // R3 accent-only shape keeps working; the server replaces the whole
    // object from what the console sends (seeded from GET).
    accentStrong: z
      .string()
      .regex(HEX_COLOR_RE, 'Must be a #rrggbb color')
      .refine(v => hexLuminance(v) <= ACCENT_MAX_LUMINANCE, 'Choose a darker color')
      .nullable()
      .optional(),
    // The second colour (the cover, the band): a value sets, null clears,
    // absent carries over. White text sits on it, so the same ceiling.
    second: z
      .string()
      .regex(HEX_COLOR_RE, 'Must be a #rrggbb color')
      .refine(v => hexLuminance(v) <= ACCENT_MAX_LUMINANCE, 'Choose a darker color')
      .nullable()
      .optional(),
    surface: z.enum(THEME_SURFACES).optional(),
    typeface: z.enum(THEME_TYPEFACES).optional(),
    wordmark: optionalTrimmed(WORDMARK_MAX),
    // Program 2, C: the site icon — a value sets, null clears, absent carries over.
    iconPath: z.string().regex(ORG_IMAGE_PATH_RE, 'Not a site image').nullable().optional(),
    // Phase 7 design overrides: absent = keep what the draft holds (the
    // console never sends them); null = clear (back to the template's).
    header: z.enum(THEME_HEADERS).nullable().optional(),
    hero: z.enum(THEME_HEROES).nullable().optional(),
    density: z.enum(THEME_DENSITIES).nullable().optional(),
    teams: z.enum(THEME_TEAMS).nullable().optional(),
    width: z.enum(THEME_WIDTHS).nullable().optional(),
    // The fixed look: a value sets, null clears (follow the visitor), absent carries over.
    appearance: z.enum(THEME_APPEARANCES).nullable().optional(),
  }),
  z.object({
    action: z.literal('set_template'),
    templateId: z.enum(TEMPLATE_IDS),
  }),
  // Site Builder phase 11: a gallery entry — family + design tokens + a seed
  // plan laid over the draft layout ('keep' = the manager's tiles survive,
  // 'clean' = their content tiles and repeats go first).
  z.object({
    action: z.literal('apply_gallery'),
    entryId: z.enum(GALLERY_ENTRY_IDS),
    mode: z.enum(GALLERY_MODES).optional(),
  }),
  z.object({ action: z.literal('reset_order') }),
  // Dec 19 2026 (website setup, step 2): the section list's order. Only the
  // rows' order moves; the labels and the pages' places in the header stay.
  z.object({
    action: z.literal('set_module_order'),
    keys: z.array(z.enum(TOGGLEABLE_MODULE_KEYS)).min(1).max(TOGGLEABLE_MODULE_KEYS.length),
  }),
  z.object({
    action: z.literal('set_nav'),
    items: z
      .array(
        z.object({
          // Program 2, B: a page's header position rides the same list.
          key: z.union([z.enum(TOGGLEABLE_MODULE_KEYS), z.string().regex(PAGE_NAV_KEY_RE)]),
          label: optionalTrimmed(NAV_LABEL_MAX),
        })
      )
      .max(40),
  }),
  // Program 2, B (Sep 11 2026): pages live in the snapshot; these are the
  // console's and the editor's page writes. The server mints `add_page`'s id
  // and timestamp; the reducer refuses a taken or reserved slug (no change)
  // and a page past PAGES_PER_SITE_MAX (the server answers 4xx first).
  z.object({
    action: z.literal('add_page'),
    title: boundedTrimmed(120),
    slug: z.string().trim().toLowerCase().max(PAGE_SLUG_MAX).optional(),
  }),
  z.object({
    action: z.literal('set_page'),
    pageId: z.uuid(),
    title: optionalTrimmed(120),
    slug: z.string().trim().toLowerCase().max(PAGE_SLUG_MAX).optional(),
    visibility: z.enum(['public', 'draft']).optional(),
    inNav: z.boolean().optional(),
  }),
  z.object({ action: z.literal('remove_page'), pageId: z.uuid() }),
  // Program 2, C (Sep 11 2026): the site's SEO and footer — whole-object
  // replaces like set_hero / set_contact (the panel sends every field).
  z.object({
    action: z.literal('set_seo'),
    title: optionalTrimmed(SEO_TITLE_MAX),
    description: optionalTrimmed(SEO_DESCRIPTION_MAX),
    imagePath: z.string().regex(ORG_IMAGE_PATH_RE, 'Not a site image').nullable().optional(),
  }),
  z.object({
    action: z.literal('set_footer'),
    text: optionalTrimmed(FOOTER_TEXT_MAX),
    links: z.array(z.object({ label: boundedTrimmed(FOOTER_LINK_LABEL_MAX), url: httpsUrl })).max(FOOTER_LINKS_MAX).optional(),
    showSocials: z.boolean().optional(),
    sponsorBar: z.enum(FOOTER_SPONSOR_BARS).optional(),
  }),
  z.object({
    action: z.literal('set_sponsors'),
    sponsors: z
      .array(
        z.object({
          name: boundedTrimmed(80),
          url: httpsUrl.optional(),
          // A site asset path; the server re-asserts THIS site's prefix
          // (the schema can't know the site id — the cross-site guard).
          logoPath: z.string().regex(ORG_MEDIA_PATH_RE, 'Not a site asset path').optional(),
          tier: z.enum(SPONSOR_TIERS).optional(),
        })
      )
      .max(20),
  }),
  z.object({
    action: z.literal('set_documents'),
    documents: z
      .array(
        z
          .object({
            title: boundedTrimmed(80),
            // A stored PDF (server re-asserts THIS site's prefix) OR an https link.
            path: z.string().regex(ORG_DOCUMENT_PATH_RE, 'Not a site document').optional(),
            url: httpsUrl.optional(),
          })
          .refine(d => !!d.path !== !!d.url, 'Provide a file or a link, not both')
      )
      .max(20),
  }),
  z.object({
    // S2: one course's photo on the `courses` module config (absent path
    // = remove). The server re-asserts THIS site's asset prefix.
    action: z.literal('set_course_photo'),
    courseId: z.string().regex(COURSE_ID_RE, 'Not a course id'),
    path: z.string().regex(ORG_IMAGE_PATH_RE, 'Not a site image').optional(),
    alt: optionalTrimmed(HERO_IMAGE_ALT_MAX),
    /** N6: set/clear ONE hole's photo instead of the course photo. */
    hole: z.number().int().min(1).max(HOLE_PHOTO_MAX_HOLE).optional(),
  }),
  // M2 (program 10): curate a member's round photo onto the gallery
  // (the server re-runs the member-photo gate before storing).
  z.object({
    action: z.enum(['set_gallery_pick', 'remove_gallery_pick']),
    mediaId: z.uuid(),
  }),
  z.object({
    action: z.literal('set_contact'),
    /** H3: the field order (a subset of CONTACT_FIELD_ORDER; the rest follow). */
    order: z.array(z.enum(CONTACT_FIELD_ORDER)).max(CONTACT_FIELD_ORDER.length).optional(),
    email: z.string().trim().toLowerCase().max(200).pipe(z.email()).optional(),
    phone: z.string().trim().min(3).max(40).optional(),
    website: httpsUrl.optional(),
    // S1: the golf club's contact card.
    address: z.array(boundedTrimmed(CONTACT_ADDRESS_LINE_MAX)).max(CONTACT_ADDRESS_LINES).optional(),
    hours: optionalTrimmed(CONTACT_HOURS_MAX),
    directionsUrl: httpsUrl.optional(),
    social: z
      .object({
        instagram: httpsUrl.refine(v => socialHostOk('instagram', v), 'Not an Instagram link').optional(),
        facebook: httpsUrl.refine(v => socialHostOk('facebook', v), 'Not a Facebook link').optional(),
        x: httpsUrl.refine(v => socialHostOk('x', v), 'Not an X link').optional(),
        youtube: httpsUrl.refine(v => socialHostOk('youtube', v), 'Not a YouTube link').optional(),
      })
      .optional(),
  }),
]);
export type SitePatchInput = z.infer<typeof SitePatchSchema>;

// ── Revisions (Site Builder phase 2, mig 180) ───────────────────────────────
// POST /site/revisions is one action union like SitePatchSchema: publish the
// draft (optional label), discard it, restore an older revision INTO the
// draft, or (re)label a revision. Labels are ≤60 (the DB CHECK).
export const REVISION_LABEL_MAX = 60;

export const RevisionActionSchema = z.union([
  z.object({ action: z.literal('publish'), label: optionalTrimmed(REVISION_LABEL_MAX) }),
  z.object({ action: z.literal('discard') }),
  z.object({ action: z.literal('restore'), revisionId: z.uuid() }),
  z.object({
    action: z.literal('label'),
    revisionId: z.uuid(),
    label: z.string().trim().min(1).max(REVISION_LABEL_MAX).nullable(),
  }),
]);
export type RevisionActionInput = z.infer<typeof RevisionActionSchema>;

/** Public section titles, shared by the site home, the layout nav, and
 *  the module subpages (hero deliberately absent — it has no heading). */
export const MODULE_TITLES: Record<string, string> = {
  standings: 'Standings',
  schedule: 'Schedule',
  teams: 'Teams',
  staff: 'Staff',
  venues: 'Venues',
  affiliations: 'Affiliations',
  sponsors: 'Sponsors',
  contact: 'Contact',
  news: 'News',
  gallery: 'Gallery',
  register: 'Register',
  courses: 'Courses',
  divisions: 'Divisions',
  leaders: 'Stat leaders',
  documents: 'Documents',
  members: 'Members',
};

/** The module keys that have their own subpage under /org/{slug}/.
 *  An entry must land WITH its route (a nav link must never precede its
 *  destination). */
export const MODULE_SUBPAGE_KEYS = [
  'news',
  'standings',
  'schedule',
  'teams',
  'gallery',
  'courses',
  'divisions',
  'leaders',
  'documents',
  'members',
] as const;

// ── Custom pages (phase 3 R3) ───────────────────────────────────────────────
// org_site_pages.body is an ORDERED BLOCK ARRAY (the masterplan's own
// recommendation). Slugs ride the same DNS-ish regex as subdomains but
// with no length floor (the DB CHECK), PLUS an app-side denylist so
// /org/{slug}/{page} can never shadow a module route or a future static
// surface — this enforces the R1 comment above MODULE_KEYS.

export const RESERVED_PAGE_SLUGS: ReadonlySet<string> = new Set([
  ...MODULE_KEYS,
  'assets',
  'site',
  'admin',
  'api',
  'p',
  'pages',
  'home',
  'index',
  // R4: Next metadata-route convention names — a page slug must never
  // shadow (or be shadowed by) the generated og/icon/robots routes.
  'opengraph-image',
  'twitter-image',
  'icon',
  'apple-icon',
  'robots',
  'sitemap',
  // Cleanup round: the draft-preview route family.
  'preview',
  // Phase 8: the player pages and the week hub (static routes shadow the
  // [pageSlug] segment, so a page must never claim them).
  'players',
  'week',
]);
export const PAGES_PER_SITE_MAX = 20;

export function isValidPageSlug(slug: string): boolean {
  return (
    slug.length >= 1 &&
    slug.length <= PAGE_SLUG_MAX &&
    SUBDOMAIN_RE.test(slug) &&
    !RESERVED_PAGE_SLUGS.has(slug)
  );
}

/** Title → slug candidate: the slugifyOrgName pipeline without the
 *  3-char floor (a 1-char page slug is legal at the DB level). */
export function slugifyPageTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PAGE_SLUG_MAX)
    .replace(/-+$/g, '');
}

export const PAGE_BODY_MAX_BLOCKS = 40;

export const PageBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), text: boundedTrimmed(120) }),
  z.object({ type: z.literal('paragraph'), text: boundedTrimmed(2000) }),
  z.object({
    type: z.literal('image'),
    path: z.string().regex(ORG_MEDIA_PATH_RE, 'Not a site asset path'),
    alt: boundedTrimmed(200),
    // Intrinsic dimensions, measured client-side at upload (kills the
    // CLS placeholder tradeoff). Optional — pre-existing blocks lack them.
    width: z.number().int().positive().max(10000).optional(),
    height: z.number().int().positive().max(10000).optional(),
  }),
  z.object({
    type: z.literal('link-list'),
    links: z.array(z.object({ label: boundedTrimmed(80), url: httpsUrl })).min(1).max(20),
  }),
]);
export type PageBlock = z.infer<typeof PageBlockSchema>;
export const PageBodySchema = z.array(PageBlockSchema).max(PAGE_BODY_MAX_BLOCKS);

export const PageCreateSchema = z.object({
  title: boundedTrimmed(120),
  // Regex + denylist are enforced server-side via isValidPageSlug (the
  // schema alone can't express the denylist message usefully).
  slug: z.string().trim().toLowerCase().max(PAGE_SLUG_MAX).optional(),
});
export type PageCreateInput = z.infer<typeof PageCreateSchema>;

export const PagePatchSchema = z
  .object({
    title: boundedTrimmed(120).optional(),
    body: PageBodySchema.optional(),
    visibility: z.enum(['public', 'draft']).optional(),
  })
  .refine(
    o => o.title !== undefined || o.body !== undefined || o.visibility !== undefined,
    'Nothing to update'
  );
export type PagePatchInput = z.infer<typeof PagePatchSchema>;

// ── News posts (phase 3.5, mig 156) ─────────────────────────────────────────
// Same block body as pages; published_at IS the draft/live state and the
// feed order. Slugs share the page regex + the reserved denylist.

export const NEWS_PER_SITE_MAX = 200;

export const NewsCreateSchema = z.object({
  title: boundedTrimmed(120),
  slug: z.string().trim().toLowerCase().max(PAGE_SLUG_MAX).optional(),
});
export type NewsCreateInput = z.infer<typeof NewsCreateSchema>;

/** N3 (243): what the newsroom composer edits — the server routes it to the
 *  columns (an unpublished post) or the draft (a live one), news-state.ts. */
export const NEWS_SUMMARY_MAX = 280;
export const NewsEditSchema = z
  .object({
    title: boundedTrimmed(120).optional(),
    summary: z.string().trim().max(NEWS_SUMMARY_MAX).transform(v => (v ? v : null)).nullable().optional(),
    body: PageBodySchema.optional(),
    coverPath: z.string().regex(ORG_IMAGE_PATH_RE, 'Not a site image').nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    divisionId: z.uuid().nullable().optional(),
    audience: z.enum(['public', 'members']).optional(),
    notifyMembers: z.boolean().optional(),
    bannerUntil: z.string().regex(ISO_DAY_RE, 'YYYY-MM-DD').nullable().optional(),
  })
  .strict()
  .refine(e => !(e.teamId && e.divisionId), 'Tag a team or a division, not both');
export type NewsEditInput = z.infer<typeof NewsEditSchema>;

export const NewsPatchSchema = z
  .object({
    title: boundedTrimmed(120).optional(),
    body: PageBodySchema.optional(),
    publish: z.boolean().optional(),
    // N3 (243): the newsroom — an autosaved edit (routed to the columns or
    // the draft), the updated_at the editor last saw (a compare-and-set),
    // publish at a time (future = scheduled), and "Update" (promote the draft).
    edit: NewsEditSchema.optional(),
    expectUpdatedAt: z.string().min(10).max(40).optional(),
    // A1 (243): the post's SETTINGS for telling people — they act at once
    // (like audience), never through a live post's draft.
    notifyMembers: z.boolean().optional(),
    bannerUntil: z.string().regex(ISO_DAY_RE, 'YYYY-MM-DD').nullable().optional(),
    publishAt: z.iso.datetime({ offset: true }).optional(),
    promote: z.literal(true).optional(),
    // Phase 9 V5 (176): 'members' hides the post from a PRIVATE club's site.
    audience: z.enum(['public', 'members']).optional(),
    // Program 3, D4 (189): pinned to the top of the news page and the home's pinned-first sort.
    pinned: z.boolean().optional(),
    // Authority (240): put a soft-deleted post back (alone — nothing else rides with it).
    restore: z.literal(true).optional(),
  })
  .refine(
    o => !o.restore || (o.title === undefined && o.body === undefined && o.publish === undefined && o.audience === undefined && o.pinned === undefined && o.edit === undefined && o.publishAt === undefined && o.promote === undefined && o.notifyMembers === undefined && o.bannerUntil === undefined),
    'A restore changes nothing else'
  )
  .refine(o => !(o.publish === false && (o.publishAt !== undefined || o.promote)), 'Unpublish changes nothing else')
  .refine(
    o =>
      o.restore === true || o.title !== undefined || o.body !== undefined || o.publish !== undefined || o.audience !== undefined || o.pinned !== undefined ||
      o.edit !== undefined || o.publishAt !== undefined || o.promote === true || o.notifyMembers !== undefined || o.bannerUntil !== undefined,
    'Nothing to update'
  );
export type NewsPatchInput = z.infer<typeof NewsPatchSchema>;

/** Defensive render-side parse: unknown body jsonb → valid blocks only
 *  (drops anything malformed; never throws — the public-render rule). */
export function parsePageBody(body: unknown): PageBlock[] {
  if (!Array.isArray(body)) return [];
  const out: PageBlock[] = [];
  for (const block of body.slice(0, PAGE_BODY_MAX_BLOCKS)) {
    const parsed = PageBlockSchema.safeParse(block);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

// ── Schedule query clamps (phase 3 R2) ──────────────────────────────────────
// The public schedule reads take caller-supplied limit/range params; both
// are clamped here (pure, node-testable) so no caller can turn the
// viewer-independent read into an unbounded scan.

export const SCHEDULE_LIMIT_DEFAULT = 10;
export const SCHEDULE_LIMIT_MAX = 50;
export const SCHEDULE_RANGE_MAX_DAYS = 365;

export interface ScheduleQuery {
  limit: number;
  rangeDays?: number;
}

function toInt(value: unknown): number | null {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isFinite(n) ? Math.floor(n) : null;
}

export function clampScheduleQuery(
  input: { limit?: unknown; rangeDays?: unknown } = {}
): ScheduleQuery {
  const limitRaw = toInt(input.limit);
  const limit =
    limitRaw === null
      ? SCHEDULE_LIMIT_DEFAULT
      : Math.min(Math.max(limitRaw, 1), SCHEDULE_LIMIT_MAX);
  const rangeRaw = toInt(input.rangeDays);
  if (rangeRaw === null) return { limit };
  return { limit, rangeDays: Math.min(Math.max(rangeRaw, 1), SCHEDULE_RANGE_MAX_DAYS) };
}

// ── Custom domains (phase 6b C1) ────────────────────────────────────────────
// Normalization + reserve checks live in domains.ts (pure); the schema
// only bounds the raw text a manager pastes.
export const DomainClaimSchema = z.object({
  domain: z.string().trim().min(3).max(300),
});
export const AdminDomainActionSchema = z.object({
  siteId: z.uuid(),
  action: z.enum(['retry-attach', 'probe']),
});

// ── Program 2, C (Sep 11 2026): SEO and footer configs ──────────────────────
// org_sites.seo_config / footer_config (mig 186) — mirrored from the snapshot
// on publish like hero_config. Parsed defensively at render; never throw.

export interface SeoConfig {
  title: string | null;
  description: string | null;
  /** A site image (org-media/{siteId}/…) for the social card; null = card.png. */
  imagePath: string | null;
}

export interface FooterConfig {
  text: string | null;
  links: { label: string; url: string }[];
  /** Render the contact card's social links in the footer. */
  showSocials: boolean;
  /** L3: the site-wide sponsor strip — 'off' unless the manager places it. */
  sponsorBar: FooterSponsorBar;
}

export function parseSeoConfig(raw: unknown): SeoConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  return {
    title: text(r.title, SEO_TITLE_MAX),
    description: text(r.description, SEO_DESCRIPTION_MAX),
    imagePath: typeof r.imagePath === 'string' && ORG_IMAGE_PATH_RE.test(r.imagePath) ? r.imagePath : null,
  };
}

export function parseFooterConfig(raw: unknown): FooterConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const links: { label: string; url: string }[] = [];
  if (Array.isArray(r.links)) {
    for (const item of r.links.slice(0, FOOTER_LINKS_MAX)) {
      if (!item || typeof item !== 'object') continue;
      const { label, url } = item as Record<string, unknown>;
      if (typeof label !== 'string' || !label.trim() || typeof url !== 'string' || !httpsUrl.safeParse(url).success) continue;
      links.push({ label: label.trim().slice(0, FOOTER_LINK_LABEL_MAX), url: url.trim() });
    }
  }
  return {
    text: typeof r.text === 'string' && r.text.trim() ? r.text.trim().slice(0, FOOTER_TEXT_MAX) : null,
    links,
    showSocials: r.showSocials === true,
    sponsorBar: typeof r.sponsorBar === 'string' && (FOOTER_SPONSOR_BARS as readonly string[]).includes(r.sponsorBar) ? (r.sponsorBar as FooterSponsorBar) : 'off',
  };
}
