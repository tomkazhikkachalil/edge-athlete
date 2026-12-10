import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The live stage (Tom's spec, Dec 1 2026): the shape of the surface, read
// from source (the suite has no DOM). The rules have their own tests
// (src/lib/golf/__tests__/live-stage.test.ts).
const code = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const page = code('src/app/(app)/live/[groupPostId]/page.tsx');
const stage = code('src/components/golf/live/LiveStage.tsx');
const rail = code('src/components/golf/live/CheerRail.tsx');
const hole = code('src/components/golf/live/StageHole.tsx');
const options = code('src/components/golf/live/RoundOptions.tsx');
const css = code('src/app/globals.css');

describe('which rounds get the stage', () => {
  it('a casual round; a round that belongs to an event keeps the page it had', () => {
    expect(page).toContain('const stageRound = !!scorecard && !scorecard.sport_event && !(scorecard.group_post as { sport_event_round_id?: string | null }).sport_event_round_id;');
    expect(page).toMatch(/\{stageRound \? \(\s*<div className=\{`absolute inset-0 \$\{tab === 'score' \|\| !mapAvailable \? '' : 'invisible pointer-events-none'\}`\}>\s*<LiveStage/);
    // The event round's own parts are still the page's.
    for (const kept of ['<SharedRoundQuickView', '<LiveCheers contextKey', '<GroupScoreCard', '<GroupSwitcher', '<CourseInfoCard']) expect(page).toContain(kept);
  });
  it('the stage draws the hole, so it asks for the hole detail at once', () => {
    expect(page).toContain("const wantHoleDetail = stageRound || tab === 'map' || scoringParticipantId !== null;");
  });
  it('the app top bar is hidden on a phone while the stage is in front, and stays mounted', () => {
    expect(page).toMatch(/<div className=\{stageRound && \(tab === 'score' \|\| !mapAvailable\) \? 'max-\[899px\]:hidden' : undefined\} data-live-app-bar="">\s*<AppHeader \/>/);
  });
  it('the map view keeps its own bar; the stage carries its own Back, badge and Map key', () => {
    expect(page).toContain("{(!stageRound || (tab === 'map' && mapAvailable)) && (");
    expect(stage).toContain('data-live-back=""');
    expect(stage).toContain('<RoundBadge status="live" scope="live" />');
    expect(stage).toContain('data-live-map-key=""');
    expect(page).toContain("onOpenMap={mapAvailable ? () => setTab('map') : undefined}");
  });
});

describe('every function has its new place (the spec\'s A3)', () => {
  it('Continue scoring: the foot, for someone who is scoring; the scoring card still opens by itself once', () => {
    expect(page).toContain("onContinue={entry.mode === 'score' && !scoringParticipantId ? () => { void openScorer(entry.participantId); } : undefined}");
    expect(page).toContain("if (!autoOpened && entry.mode === 'score' && !scoringParticipantId && !groupCard) {");
    expect(stage).toContain('data-live-continue=""');
  });
  it('Finish, Manage and Delete: the options key, the owner\'s; each asks as the round card did', () => {
    expect(stage).toContain('const showOptions = !final && (owner || partner);');
    expect(options).toContain("const canFinish = owner && group_post.status === 'active';");
    expect(options).toContain("const canDelete = owner && group_post.status !== 'completed';");
    // Delete asks as the round card did. Finish is a slide since Dec 10 2026
    // (the after-the-round spec's A12 and R1): the slide is the confirmation,
    // the confirm's words sit behind the info icon, and the round card keeps
    // its own dialog.
    for (const copy of ['DELETE_ROUND_TITLE', 'DELETE_ROUND_CONFIRM', 'DISCARD_ROUND_CONFIRM_PARTNERS(partners)', 'DISCARD_ROUND_CONFIRM']) {
      expect(options).toContain(`COPY.FORMS.${copy}`);
      expect(code('src/components/golf/SharedRoundQuickView.tsx')).toContain(`COPY.FORMS.${copy.replace('(partners)', '')}`);
    }
    for (const copy of ['FINISH_ROUND_TITLE', 'FINISH_ROUND_CONFIRM']) {
      expect(options).not.toContain(`COPY.FORMS.${copy}`);
      expect(code('src/components/golf/SharedRoundQuickView.tsx')).toContain(`COPY.FORMS.${copy}`);
    }
    expect(options).toContain('tone="finish"');
    expect(options).toContain('ariaLabel="Slide to finish"');
    expect(options).toContain("keyProps={{ 'data-round-finish': '' }}");
    expect(options).toContain('onConfirm={() => { void endRound(); }}');
    expect(options).toContain('{COPY.FORMS.FINISH_ROUND_INFO}');
    expect(options).toContain('useEndRound(group_post.id, onFinished)');
    expect(options).toContain('useDeleteRound(group_post.id, onDeleted)');
    expect(page).toContain('onFinished={() => router.replace(viewPostHref)}');
    expect(page).toContain("onDeleted={() => router.replace('/feed')}");
  });
  it('the full scorecard dialog keeps a door for everyone, and one for a partner behind the options key', () => {
    expect(stage).toContain('data-live-full-card=""');
    expect(options).toContain('data-round-full-card=""');
    expect(page).toContain('onFullCard={() => setShowFullCard(true)}');
  });
  it('a final round: the course for a headline, and its two actions pinned at the foot', () => {
    // Dec 10 2026 (the after-the-round spec's R3, H1, H2): the panel's sentence is gone.
    expect(stage).not.toContain('This round is final');
    expect(stage).toContain('data-live-final-headline=""');
    expect(stage).toContain('{finalTitleLine(model)}');
    expect(stage).toContain('<div className="live-stage-foot flex shrink-0 gap-2 px-4 pt-2.5" data-live-foot="" data-live-final="">');
    expect(stage).toContain("data-live-fix-card={canFixScores ? '' : undefined}");
    expect(stage).toContain('data-live-finished-elsewhere=""');
    expect(stage).toContain('View the post');
    expect(stage).toContain('Your card is complete — waiting on the rest of the group.');
  });
});

describe('the cheer rail keeps the app\'s rules', () => {
  it('the six reactions in the app\'s order, through the one hook', () => {
    expect(stage).toContain("const cheers = useCheers(contextKey, true, { history: true });");
    expect(stage).toContain('<CheerRail contextKey={contextKey} cheers={cheers}');
    expect(rail).toContain('CHEERS.map(c =>');
  });
  it('a round that is not live takes no cheer; a signed-out tap asks to log in; nothing stops a second tap', () => {
    expect(rail).toContain('if (!live) return;');
    expect(rail).toContain('if (!signedIn) { onNeedsLogin(); return; }');
    expect(rail).not.toMatch(/disabled=\{[^}]*sent/);
  });
  it('the hooks the cheers spec reads are kept', () => {
    for (const hook of ['data-cheers={contextKey}', 'data-cheers-total', 'data-cheer={c.key}', 'data-cheer-float']) expect(rail).toContain(hook);
  });
});

describe('the stage\'s drawing', () => {
  it('only what the data holds, and the data\'s credit wherever it is drawn', () => {
    expect(hole).toContain('projectHoleStage(');
    expect(hole).toContain('© OpenStreetMap contributors');
    expect(hole).toMatch(/\{drawing && \(\s*<a\s+href="https:\/\/www\.openstreetmap\.org\/copyright"/);
    // A plain drawing: no map library.
    expect(hole).not.toMatch(/from ['"](leaflet|react-leaflet)/);
  });
  it('a new hole fades in (300 ms)', () => {
    expect(hole).toContain("key={hole ?? 'none'}");
    expect(css).toContain('.live-stage-drawing { animation: live-stage-in 300ms ease-out both; }');
  });
});

describe('the look', () => {
  it('every new token has a light and a dark value', () => {
    for (const token of ['--mech-stage-top', '--mech-stage-bottom', '--mech-map-mint', '--mech-strip-cell', '--mech-sheet', '--mech-finish-key', '--mech-finish-ink']) {
      expect(css.split(`${token}:`).length - 1, token).toBe(2);
    }
  });
  it('no hex colour at a call site', () => {
    for (const file of ['LiveStage', 'StageHole', 'CheerRail', 'HoleStrip', 'LiveTabs', 'RoundOptions']) {
      expect(code(`src/components/golf/live/${file}.tsx`), file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
  it('what lies over the picture is sized in px, never rem (enlarged text must not push overlays together)', () => {
    const over = stage.slice(stage.indexOf('<section className="live-stage relative'), stage.indexOf('<HoleStrip'));
    expect(over).not.toMatch(/\b(h|w|gap|px|pl|pr|left|right|top|bottom)-([1-9]\d*(\.5)?|0\.5)\b(?!px)/);
    expect(rail.slice(rail.indexOf('<div className="live-stage-rail'))).not.toMatch(/\b(h|w|gap|px|right)-([1-9]\d*(\.5)?|0\.5)\b(?!px)/);
  });
  it('the hole being played wears the live ring on the strip and on the Scorecard tab', () => {
    expect(css).toMatch(/\.live-stage-cell\[data-current\], \.ea-mech-final-cell\[data-current\] \{ box-shadow: inset 0 0 0 2px var\(--mech-live\); animation: live-stage-pulse 1\.6s/);
  });
  it('from 900 px, and on a phone held sideways: the stage beside the tabs', () => {
    expect(css).toMatch(/@media \(min-width: 900px\), \(max-height: 480px\) and \(orientation: landscape\) \{\s*\.live-stage-shell \{ display: grid; grid-template-columns: minmax\(0, 3fr\) minmax\(0, 2fr\);/);
  });
});

describe('cheers in the Feed carry names; the watching count', () => {
  const hook = code('src/hooks/useCheers.ts');
  const watch = code('src/hooks/useRoundWatchers.ts');
  it('one read serves the rail and the Feed; the page adds its own cheers until the list has them', () => {
    expect(hook).toContain("if (wantsHistory) q.set('history', '1');");
    expect(hook).toContain('return { totals, total, live, ready, floats, send, history, mine };');
    expect(stage).toContain("cheers.mine.filter(c => !listed.has(c.id)).map(c => ({ id: c.id, cheer: c.cheer, at: c.at, by: { id: viewerId, name: 'You' } }))");
    expect(stage).toContain('cheers: feedCheers,');
  });
  it('a key the viewer has used is lit: from what this page sent and from the list', () => {
    expect(stage).toContain("cheers.history.filter(c => c.by?.id === viewerId).map(c => c.cheer)");
    expect(rail).toContain('const mine = sent.has(c.key);');
  });
  it('1 to 6 send the cheers on a keyboard, never with a modifier, while typing or under a dialog', () => {
    expect(rail).toContain("if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || !/^[1-6]$/.test(e.key)) return;");
    expect(rail).toContain("el.closest('[role=\"dialog\"]')");
    expect(stage).toContain('hotkeys={!quiet}');
  });
  it('the watching count: one key per browser, never the account id; no count when the channel is not connected', () => {
    expect(watch).toContain('const key = watcherId(storage, () => crypto.getRandomValues(new Uint8Array(16)));');
    expect(watch).toContain("supabase.channel(watchChannel(groupPostId), { config: { presence: { key } } })");
    expect(watch).not.toMatch(/user\.id|userId|profile/);
    expect(watch).toContain('else { tracked = false; setCount(null); }');
    expect(watch).toContain('const HIDDEN_LEAVE_MS = 30_000;');
    expect(stage).toContain('{watching !== null && watching > 0 && (');
  });
  it('from 900 px the round options are a menu under their key', () => {
    expect(css).toMatch(/@media \(min-width: 900px\) \{\s*\.live-stage-sheet \{ left: auto; bottom: auto; top: var\(--options-top, 120px\); right: var\(--options-right, 24px\);/);
  });
});
