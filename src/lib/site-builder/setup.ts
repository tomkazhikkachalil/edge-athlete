// ── The five-step website setup (Dec 19 2026) — pure rules, no runtime imports ──
// Tom's "Website Setup and Admin" spec (v2, 8 Dec 2026), section 2: Sport →
// Address → Look → Sections → Admin, the same five steps for every sport.
// Only the section list and its pages come from the sport. Golf is the first
// (and, today, the only) sport with a list.
//
// A SECTION is what the owner switches; behind it sit one or more of the
// site's modules (`org_site_modules`). Off hides, never deletes: the setup
// writes `set_module` and nothing else for a section.
//
// The pages a section names are the pages that EXIST on the public site
// today. A page the spec plans and the site does not have yet (Tee times,
// Tournament, Album, Hole) is not listed: the count the owner reads is real.
//
// The client screen and the server call both read this file, so the server
// derives the same actions the screen showed.

import type { ToggleableModuleKey } from '@/lib/org-sites/validate';
import type { SnapshotAction } from './snapshot';

export const SETUP_STEPS = ['sport', 'address', 'look', 'sections', 'admin'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export const SETUP_STEP_LABEL: Readonly<Record<SetupStep, string>> = {
  sport: 'Sport',
  address: 'Address',
  look: 'Look',
  sections: 'Sections',
  admin: 'Admin',
};

/** The sports whose section list exists. Every other sport shows "Soon". */
export const SETUP_READY_SPORTS: readonly string[] = ['golf'];

export function setupReadyFor(sportKey: string | null | undefined): boolean {
  return !!sportKey && SETUP_READY_SPORTS.includes(sportKey);
}

export const SETUP_SECTION_IDS = [
  'schedule', 'stats', 'media', 'news', 'members', 'venues', 'sponsors', 'registration', 'contact',
] as const;
export type SetupSectionId = (typeof SETUP_SECTION_IDS)[number];

export interface SetupSection {
  id: SetupSectionId;
  label: string;
  /** The site modules this switch turns on and off together. */
  modules: readonly ToggleableModuleKey[];
  /** Its pages, level 1 first. Empty = a block on the home page only. */
  pages: readonly string[];
  /** On for a new site. */
  defaultOn: boolean;
}

/** Golf, in list order (the menu and the home page follow it). */
export const GOLF_SETUP_SECTIONS: readonly SetupSection[] = [
  { id: 'schedule', label: 'Schedule', modules: ['schedule'], pages: ['Schedule', 'Round'], defaultOn: true },
  { id: 'stats', label: 'Stats', modules: ['standings', 'leaders', 'divisions'], pages: ['Standings', 'Stat leaders', 'Player'], defaultOn: true },
  { id: 'media', label: 'Media', modules: ['gallery'], pages: ['Photos'], defaultOn: true },
  { id: 'news', label: 'Announcements', modules: ['news'], pages: ['News', 'Post'], defaultOn: false },
  { id: 'members', label: 'Members', modules: ['members'], pages: ['Directory', 'Player'], defaultOn: false },
  { id: 'venues', label: 'Venues', modules: ['courses', 'venues'], pages: ['Where we play', 'Course'], defaultOn: true },
  { id: 'sponsors', label: 'Sponsors', modules: ['sponsors'], pages: [], defaultOn: false },
  { id: 'registration', label: 'Registration', modules: ['register'], pages: [], defaultOn: true },
  { id: 'contact', label: 'Contact', modules: ['contact'], pages: [], defaultOn: false },
];

/** Modules a golf site has no section for. The setup turns them off; the
 *  rows stay, so nothing is lost. */
export const GOLF_SETUP_OFF_MODULES: readonly ToggleableModuleKey[] = ['teams', 'staff', 'affiliations', 'documents'];

export function setupSectionsFor(sportKey: string | null | undefined): readonly SetupSection[] {
  return sportKey === 'golf' ? GOLF_SETUP_SECTIONS : [];
}

export type SetupSectionState = Record<SetupSectionId, boolean>;

/** A new site's switches. */
export function defaultSectionState(sections: readonly SetupSection[]): SetupSectionState {
  const state = Object.fromEntries(SETUP_SECTION_IDS.map(id => [id, false])) as SetupSectionState;
  for (const s of sections) state[s.id] = s.defaultOn;
  return state;
}

/** The switches of a site that exists: a section is on when its FIRST module
 *  is (the first is the one the section is named for). */
export function sectionStateFromModules(
  sections: readonly SetupSection[],
  modules: readonly { module_key: string; enabled: boolean }[]
): SetupSectionState {
  const enabled = new Map(modules.map(m => [m.module_key, m.enabled]));
  const state = Object.fromEntries(SETUP_SECTION_IDS.map(id => [id, false])) as SetupSectionState;
  for (const s of sections) state[s.id] = enabled.get(s.modules[0]) === true;
  return state;
}

/** How many pages the site has: Home, plus each page of each section that is
 *  on. A page two sections share (Player) is counted once. */
export function setupPageCount(sections: readonly SetupSection[], state: SetupSectionState): number {
  const pages = new Set<string>(['Home']);
  for (const s of sections) if (state[s.id]) for (const p of s.pages) pages.add(p);
  return pages.size;
}

/** What a section's row says beside its name. */
export function sectionPagesLabel(section: SetupSection): string {
  if (section.pages.length === 0) return 'On Home';
  return section.pages.length === 1 ? '1 page' : `${section.pages.length} pages`;
}

// ── Look ────────────────────────────────────────────────────────────────────
// Both colours carry white text (buttons, the cover), so every swatch sits
// under the site's own readability rule (`ACCENT_MAX_LUMINANCE`, pinned by test).

export interface SetupColour {
  name: string;
  hex: string;
}

export const SETUP_MAIN_COLOURS: readonly SetupColour[] = [
  { name: 'Gold', hex: '#b8891a' },
  { name: 'Green', hex: '#2e8b57' },
  { name: 'Sky', hex: '#2f7fc1' },
  { name: 'Red', hex: '#c8442f' },
  { name: 'Violet', hex: '#7c5cd6' },
  { name: 'Orange', hex: '#d0661a' },
  { name: 'Teal', hex: '#1f8f82' },
  { name: 'Pink', hex: '#cf4f8a' },
];

export const SETUP_SECOND_COLOURS: readonly SetupColour[] = [
  { name: 'Forest', hex: '#2f6b44' },
  { name: 'Navy', hex: '#23406e' },
  { name: 'Maroon', hex: '#7a2e3a' },
  { name: 'Plum', hex: '#56357a' },
  { name: 'Charcoal', hex: '#3a3f47' },
  { name: 'Rust', hex: '#9a4a22' },
];

export const SETUP_DEFAULT_MAIN = SETUP_MAIN_COLOURS[0].hex;
export const SETUP_DEFAULT_SECOND = SETUP_SECOND_COLOURS[0].hex;

/** The one design a sport has for now. Golf Classic: a serif heading face. */
export const SETUP_DESIGN_NAME: Readonly<Record<string, string>> = { golf: 'Golf Classic' };
const SETUP_DESIGN_TYPEFACE = 'playfair' as const;

/** Two letters for the monogram: the first letters of the first two words. */
export function monogramOf(name: string): string {
  const letters = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(w => w[0]);
  return (letters.slice(0, 2).join('') || 'EA').toUpperCase();
}

/** The address as typed: lowercase letters, digits and single hyphens. */
export function cleanAddressInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40);
}

// ── What "Create my site" writes ────────────────────────────────────────────

export interface SetupChoices {
  sections: SetupSectionState;
  main: string;
  second: string;
  appearance: 'light' | 'dark';
  /** The name on the site when it differs from the organization's. */
  wordmark?: string;
}

/** The draft actions of one setup, in order. Module switches first, then the
 *  look. `set_theme` carries over what it does not name (the icon, the
 *  editor's design keys), so a second run never clears them. */
export function setupActions(sections: readonly SetupSection[], offModules: readonly ToggleableModuleKey[], choices: SetupChoices): SnapshotAction[] {
  const actions: SnapshotAction[] = [];
  for (const s of sections) {
    for (const moduleKey of s.modules) actions.push({ action: 'set_module', moduleKey, enabled: choices.sections[s.id] === true });
  }
  for (const moduleKey of offModules) actions.push({ action: 'set_module', moduleKey, enabled: false });
  // Step 2: the site follows the section list — the home page's blocks and
  // the menu are in this order (a section's modules stay together).
  actions.push({ action: 'set_module_order', keys: sections.flatMap(s => [...s.modules]) });
  actions.push({
    action: 'set_theme',
    accent: choices.main,
    second: choices.second,
    appearance: choices.appearance,
    typeface: SETUP_DESIGN_TYPEFACE,
    wordmark: choices.wordmark || undefined,
  });
  return actions;
}
