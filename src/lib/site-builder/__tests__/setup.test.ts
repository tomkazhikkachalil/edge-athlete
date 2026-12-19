import { describe, expect, it } from 'vitest';
import { ACCENT_MAX_LUMINANCE, HEX_COLOR_RE, MODULE_SUBPAGE_KEYS, SitePatchSchema, TOGGLEABLE_MODULE_KEYS, hexLuminance, parseThemeTokens } from '@/lib/org-sites/validate';
import { applySiteAction, type SiteSnapshot } from '@/lib/site-builder/snapshot';
import {
  GOLF_SETUP_OFF_MODULES,
  GOLF_SETUP_SECTIONS,
  SETUP_MAIN_COLOURS,
  SETUP_SECOND_COLOURS,
  SETUP_SECTION_IDS,
  SETUP_STEPS,
  cleanAddressInput,
  defaultSectionState,
  monogramOf,
  sectionPagesLabel,
  sectionStateFromModules,
  setupActions,
  setupPageCount,
  setupReadyFor,
  setupSectionsFor,
} from '@/lib/site-builder/setup';

// The five-step website setup (Dec 19 2026): the rules the screen and the
// server call both read.

describe('the five steps', () => {
  it('are Sport, Address, Look, Sections, Admin, in that order', () => {
    expect([...SETUP_STEPS]).toEqual(['sport', 'address', 'look', 'sections', 'admin']);
  });

  it('are ready for golf only', () => {
    expect(setupReadyFor('golf')).toBe(true);
    expect(setupReadyFor('ice_hockey')).toBe(false);
    expect(setupReadyFor(null)).toBe(false);
    expect(setupSectionsFor('ice_hockey')).toEqual([]);
  });
});

describe('the golf section list', () => {
  it('names every section id once', () => {
    expect(GOLF_SETUP_SECTIONS.map(s => s.id)).toEqual([...SETUP_SECTION_IDS]);
  });

  it('gives every toggleable module to exactly one section, or turns it off', () => {
    const owned = GOLF_SETUP_SECTIONS.flatMap(s => s.modules);
    const all = [...owned, ...GOLF_SETUP_OFF_MODULES];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...TOGGLEABLE_MODULE_KEYS].sort());
  });

  it('names pages only for a section whose first module has a page of its own', () => {
    for (const s of GOLF_SETUP_SECTIONS) {
      const hasPage = (MODULE_SUBPAGE_KEYS as readonly string[]).includes(s.modules[0]);
      expect(s.pages.length > 0, s.id).toBe(hasPage);
    }
  });

  it('starts a new site with Schedule, Stats, Media, Venues and Registration on', () => {
    const state = defaultSectionState(GOLF_SETUP_SECTIONS);
    expect(Object.entries(state).filter(([, on]) => on).map(([id]) => id)).toEqual(['schedule', 'stats', 'media', 'venues', 'registration']);
  });

  it('counts Home and each page once (Player is shared by Stats and Members)', () => {
    const state = defaultSectionState(GOLF_SETUP_SECTIONS);
    // Home + Schedule, Round + Standings, Stat leaders, Player + Photos + Where we play, Course
    expect(setupPageCount(GOLF_SETUP_SECTIONS, state)).toBe(9);
    expect(setupPageCount(GOLF_SETUP_SECTIONS, { ...state, members: true })).toBe(10);
    const none = Object.fromEntries(SETUP_SECTION_IDS.map(id => [id, false])) as typeof state;
    expect(setupPageCount(GOLF_SETUP_SECTIONS, none)).toBe(1);
  });

  it('says how many pages a section makes', () => {
    const by = Object.fromEntries(GOLF_SETUP_SECTIONS.map(s => [s.id, sectionPagesLabel(s)]));
    expect(by.stats).toBe('3 pages');
    expect(by.media).toBe('1 page');
    expect(by.sponsors).toBe('On Home');
  });

  it('reads a section as on from its first module', () => {
    const state = sectionStateFromModules(GOLF_SETUP_SECTIONS, [
      { module_key: 'standings', enabled: false },
      { module_key: 'leaders', enabled: true },
      { module_key: 'schedule', enabled: true },
    ]);
    expect(state.stats).toBe(false);
    expect(state.schedule).toBe(true);
    expect(state.media).toBe(false);
  });
});

describe('the colours', () => {
  it('all pass the site readability rule', () => {
    for (const c of [...SETUP_MAIN_COLOURS, ...SETUP_SECOND_COLOURS]) {
      expect(HEX_COLOR_RE.test(c.hex), c.name).toBe(true);
      expect(hexLuminance(c.hex), c.name).toBeLessThanOrEqual(ACCENT_MAX_LUMINANCE);
    }
    expect(SETUP_MAIN_COLOURS).toHaveLength(8);
    expect(SETUP_SECOND_COLOURS).toHaveLength(6);
  });
});

describe('the name and the address as typed', () => {
  it('makes a two-letter monogram', () => {
    expect(monogramOf('Maple Hollow Golf League')).toBe('MH');
    expect(monogramOf('Rideau')).toBe('R');
    expect(monogramOf('  ')).toBe('EA');
  });

  it('cleans the address to lowercase letters, digits and single hyphens', () => {
    expect(cleanAddressInput('Maple Hollow  Golf!')).toBe('maple-hollow-golf-');
    expect(cleanAddressInput('--Abc')).toBe('abc');
    expect(cleanAddressInput('a'.repeat(60))).toHaveLength(40);
  });
});

describe('what Create my site writes', () => {
  const choices = {
    sections: defaultSectionState(GOLF_SETUP_SECTIONS),
    main: '#2e8b57',
    second: '#23406e',
    appearance: 'dark' as const,
  };
  const actions = setupActions(GOLF_SETUP_SECTIONS, GOLF_SETUP_OFF_MODULES, choices);

  it('is one switch per module, then the look, and each action passes the site schema', () => {
    expect(actions.filter(a => a.action === 'set_module')).toHaveLength(TOGGLEABLE_MODULE_KEYS.length);
    expect(actions[actions.length - 1].action).toBe('set_theme');
    for (const a of actions) expect(SitePatchSchema.safeParse(a).success, a.action).toBe(true);
  });

  const blank: SiteSnapshot = { v: 1, templateId: 'classic', theme: { iconPath: 'org-media/11111111-2222-3333-4444-555555555555/icon.png', header: 'pro' }, hero: {}, nav: [], contact: {}, modules: {} };
  const after = actions.reduce((s, a) => applySiteAction(s, a, { side: 'league', sportKey: 'golf' }), blank);

  it('turns the modules on and off as the sections say', () => {
    expect(after.modules.standings.enabled).toBe(true);
    expect(after.modules.leaders.enabled).toBe(true);
    expect(after.modules.news.enabled).toBe(false);
    expect(after.modules.teams.enabled).toBe(false);
    expect(after.modules.register.enabled).toBe(true);
  });

  it('puts the modules in the section list’s order, and leaves the header’s labels alone', () => {
    const order = Object.keys(after.modules).sort((a, b) => after.modules[a].sortOrder - after.modules[b].sortOrder);
    expect(order.slice(0, 12)).toEqual(['schedule', 'standings', 'leaders', 'divisions', 'gallery', 'news', 'members', 'courses', 'venues', 'sponsors', 'register', 'contact']);
    // The modules golf has no section for follow, in the order they had.
    expect(new Set(order.slice(12))).toEqual(new Set(GOLF_SETUP_OFF_MODULES));
    const labelled: SiteSnapshot = { ...blank, nav: [{ key: 'standings', label: 'Order of merit' }] };
    const moved = applySiteAction(labelled, { action: 'set_module_order', keys: ['schedule', 'standings'] }, { side: 'league', sportKey: 'golf' });
    expect(moved.nav).toEqual(labelled.nav);
  });

  it('stores both colours and the background, and keeps what it does not name', () => {
    const tokens = parseThemeTokens(after.theme);
    expect(tokens.accent).toBe('#2e8b57');
    expect(tokens.second).toBe('#23406e');
    expect(tokens.appearance).toBe('dark');
    expect(tokens.typeface).toBe('playfair');
    expect(tokens.iconPath).toBe('org-media/11111111-2222-3333-4444-555555555555/icon.png');
    expect(tokens.header).toBe('pro');
  });

  it('keeps the second colour through a theme save that does not name it, and clears it on null', () => {
    const kept = applySiteAction(after, { action: 'set_theme', accent: '#2e8b57', wordmark: undefined }, { side: 'league', sportKey: 'golf' });
    expect(parseThemeTokens(kept.theme).second).toBe('#23406e');
    const cleared = applySiteAction(after, { action: 'set_theme', accent: '#2e8b57', second: null, wordmark: undefined }, { side: 'league', sportKey: 'golf' });
    expect(parseThemeTokens(cleared.theme).second).toBeNull();
  });

  it('stores the name only when it is given', () => {
    expect(parseThemeTokens(after.theme).wordmark).toBeNull();
    const named = setupActions(GOLF_SETUP_SECTIONS, GOLF_SETUP_OFF_MODULES, { ...choices, wordmark: 'Maple Hollow' });
    const s = named.reduce((acc, a) => applySiteAction(acc, a, { side: 'league', sportKey: 'golf' }), blank);
    expect(parseThemeTokens(s.theme).wordmark).toBe('Maple Hollow');
  });
});
