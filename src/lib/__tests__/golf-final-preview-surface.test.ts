import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The golf final preview (Tom's spec, Nov 30 2026): the shape of the surface,
// read from source (the suite has no DOM). The rules have their own test
// (src/lib/golf/__tests__/final-preview.test.ts).
const code = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(process.cwd(), rel));
const composer = code('src/components/golf/GolfComposerSection.tsx');
const modal = code('src/components/CreatePostModal.tsx');
const preview = code('src/components/golf/final/GolfFinalPreview.tsx');
const plate = code('src/components/golf/final/RoundPlate.tsx');
const cards = code('src/components/golf/final/PlayerCards.tsx');
const css = code('src/app/globals.css');

describe('one preview, and the live Start step untouched', () => {
  it('an already-played round\'s last step is the preview; a live round\'s is the Start step', () => {
    expect(composer).toMatch(/currentStep\.id === 'finish' && !sharedRoundDetails\.alreadyPlayed && \(\s*<StartStep rows=\{summaryRows\} players=\{roundPlayers\} handicaps=\{handicaps\} \/>/);
    expect(composer).toMatch(/currentStep\.id === 'finish' && previewModel && \(\s*<GolfFinalPreview/);
    expect(composer).toContain('finalPreviewModel({');
  });
  it('the preview draws from the view-model and forks on nothing', () => {
    // No prop and no branch names a kind of round (the comment may).
    expect(preview).not.toMatch(/\b(alreadyPlayed|indoor|outdoor)\b\s*(\?\.|[?:=&|)}])/);
    expect(preview).toContain('model: FinalPreviewModel');
  });
  it('the removed parts are gone: the heading, the summary line and INDEX on this step (R2, R3, R4)', () => {
    const start = code('src/components/golf/round-steps/StartStep.tsx');
    expect(start).not.toContain('Your round');
    expect(start).not.toContain('data-round-player-score');
    for (const file of [preview, plate, cards]) {
      expect(file).not.toMatch(/Index/);
      expect(file).not.toContain('handicap');
    }
  });
  it('the Scores step asks for no media: the round media row is gone (R6)', () => {
    expect(exists('src/components/composer/RoundMediaRow.tsx')).toBe(false);
    expect(code('src/components/golf/round-steps/played/PlayedScoresStep.tsx')).not.toMatch(/media=|\{media\}/);
    expect(composer).not.toContain('mediaRowSlot');
    expect(modal).not.toContain('RoundMediaRow');
    expect(css).not.toContain('ea-mech-played-media');
  });
});

describe('the plate', () => {
  it('Edit goes back to the step that holds the round\'s details (A8)', () => {
    expect(composer).toContain("onEdit={() => setStepId('course')}");
  });
  it('the date is a real date input over its tile, never after today (A7)', () => {
    expect(plate).toMatch(/type="date"[\s\S]*max=\{date\.max\}/);
    expect(composer).toMatch(/max: localDayKey\(new Date\(\)\)/);
    // An editable date is the accent colour; a fixed one is the text colour.
    expect(plate).toContain("style={date ? { color: 'var(--mech-accent-light)' } : undefined}");
  });
  it('the cover is there only with media, and folds open and closed', () => {
    expect(plate).toMatch(/className="ea-mech-final-fold" data-open=\{hasCover \? '' : undefined\}/);
    expect(plate).toContain('{hasCover && <CoverCarousel items={cover} />}');
  });
  it('a logo carries its credit', () => {
    expect(composer).toMatch(/credit=\{previewLogo \? <LogoDevAttribution/);
  });
});

describe('the players', () => {
  it('the poster\'s card is open at first, one at a time; a solo card is pinned open with no chevron', () => {
    expect(cards).toContain('useState<string | null>(first?.opens ? first.id : null)');
    expect(cards).toContain('const pinned = solo && p.opens;');
    expect(cards).toContain('{p.opens && !pinned && (');
    expect(cards).toContain('onClick={() => setOpenId(open ? null : p.id)}');
  });
  it('the stats row is the model\'s: absent when the player has none', () => {
    expect(cards).toContain('{player.stats && (');
  });
});

describe('the slide posts', () => {
  it('an already-played round\'s finish is the post slide; it waits while a file uploads', () => {
    const slide = composer.slice(composer.indexOf('tone="post"'), composer.indexOf("finishControlTone={sharedRoundDetails.alreadyPlayed ? 'post' : 'live'}"));
    expect(slide).toContain('label={slideWords({ uploading, posting: false, posted: false })}');
    expect(slide).toContain('ariaLabel="Slide to post"');
    expect(slide).toContain('disabled={refusal !== null || uploading}');
    expect(slide).toContain('done={posted}');
  });
  it('the frame keeps Back at 92 by 48 beside it and holds the slide to 320 px from 900', () => {
    const flow = code('src/components/StepFlow.tsx');
    expect(flow).toContain("const postFinish = ownFinish && finishControlTone === 'post';");
    expect(flow).toContain("ownFinish && !postFinish ? 'ea-mech-back h-14 w-[72px] shrink-0 !rounded-2xl'");
    expect(flow).toContain('min-[900px]:ml-auto min-[900px]:w-80 min-[900px]:flex-none');
  });
  it('the round is posted only when all of it saved; otherwise it stays a draft', () => {
    expect(modal).toContain('if (golfValue.sharedRoundDetails.alreadyPlayed && !partial && groupPost?.post_id) {');
    expect(modal).toContain("body: JSON.stringify({ postId: groupPost.post_id, action: 'post', onFeed: feedSwitch })");
    expect(modal).toContain('const nextPath = afterPublishPath(groupPost, published);');
  });
  it('media is attached one at a time, in the order shown (the first is the cover)', () => {
    const submit = code('src/components/golf/shared-round-submit.ts');
    expect(submit).toContain('for (const file of mediaFiles) {');
    expect(submit).not.toContain('Promise.allSettled');
  });
});

describe('the look lives in tokens, in both themes', () => {
  it('every new token has a light and a dark value', () => {
    for (const token of ['--mech-tint-panel', '--mech-tint-line', '--mech-tint-depth', '--mech-final-line', '--mech-final-rule', '--mech-cell-line', '--mech-badge-ring', '--mech-final-dim', '--mech-upload-text']) {
      expect(css.split(`${token}:`).length - 1, token).toBe(2);
    }
  });
  it('no hex colour at a call site in the preview', () => {
    for (const file of ['GolfFinalPreview', 'RoundPlate', 'PlayerCards', 'NineGrid', 'CoverCarousel', 'icons']) {
      expect(code(`src/components/golf/final/${file}.tsx`), file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
  it('one easing and one duration for everything that opens or closes', () => {
    expect(css).toContain('--mech-ease: cubic-bezier(0.3, 1, 0.4, 1)');
    expect(css).toMatch(/\.ea-mech-final-fold \{[^}]*transition: grid-template-rows 320ms var\(--mech-ease\)/);
    expect(css).toMatch(/\.ea-mech-final-chevron \{[^}]*transition: transform 320ms var\(--mech-ease\)/);
  });
  it('from 900 px: a 440 px column and the players beside it', () => {
    expect(css).toMatch(/@media \(min-width: 900px\) \{\s*\.ea-mech-final \{ grid-template-columns: 440px minmax\(0, 1fr\);/);
  });
});

describe('a finished live round gets the same preview on its draft page', () => {
  const page = code('src/app/(app)/athlete/drafts/[postId]/page.tsx');
  const saved = code('src/components/golf/final/SavedRoundPreview.tsx');
  it('a finished golf round\'s review is the saved-round preview; a round in progress and other drafts are as before', () => {
    expect(page).toContain('const golfRound = roundInProgress ? null : golfRoundOf(post);');
    expect(page).toMatch(/if \(golfRound\) \{\s*return shell\(\s*<>\s*<SavedRoundPreview/);
    expect(page).toContain('<PostCard post={post} currentUserId={user.id} showActions={false} inReview />');
    expect(page).toContain('data-draft-in-progress=""');
  });
  it('it is the ONE preview, fed from the saved round', () => {
    expect(saved).toContain('finalPreviewModel(savedRoundPreviewInput(round, { units: sys, logoUrl: logo }))');
    expect(saved).toMatch(/<GolfFinalPreview\s+model=\{model\}\s+cover=\{saved\}/);
    // The date is the day it was played, and there is no step to go back to.
    const props = saved.slice(saved.indexOf('<GolfFinalPreview'), saved.indexOf('story={'));
    expect(props).not.toMatch(/\bdate=\{/);
    expect(props).not.toContain('onEdit=');
  });
  it('Keep as draft and Delete stay; Back keeps the draft; the slide posts', () => {
    expect(page).toContain('data-draft-keep=""');
    expect(page).toContain('data-draft-delete=""');
    expect(page).toContain('onBack={() => void handleKeep()}');
    expect(page).toContain('onPost={() => void handlePost()}');
    expect(saved).toContain('ariaLabel="Slide to post"');
    expect(saved).toContain('disabled={!canEdit || uploading || disabled || removing !== null}');
  });
  it('a changed round is read again without resetting the notes being typed', () => {
    const refresh = page.slice(page.indexOf('const refreshPost = useCallback'), page.indexOf('// Autosave'));
    expect(refresh).toContain('setPost(body.post);');
    expect(refresh).not.toContain('setCaption');
  });
  it('a saved round\'s media is added and removed, never arranged; a remove is asked first', () => {
    expect(saved).toContain('arrange={false}');
    expect(saved).toContain("if (!locked && !id.startsWith('pending-')) setAskRemove(id);");
    expect(saved).toContain('This cannot be undone.');
    const media = code('src/components/composer/MediaSection.tsx');
    expect(media).toContain('arrange = true }: MediaSectionProps');
    expect(media).toContain('{selected && arrange && (');
  });
  it('the order rule is a pure file both sides read (the client never imports the server mirror)', () => {
    expect(code('src/lib/golf/round-media-order.ts')).not.toMatch(/^import /m);
    expect(code('src/lib/golf/round-mirror.ts')).toContain("import { roundMediaOrder } from './round-media-order';");
    expect(code('src/lib/golf/final-preview-saved.ts')).not.toContain('round-mirror');
    expect(saved).not.toContain('round-mirror');
  });
  it('the foot is pinned above the phone tab bar and the chat dock\'s lane (the Messages pill never covers the slide)', () => {
    expect(css).toMatch(/\.ea-mech-final-foot \{ position: sticky; bottom: calc\(var\(--ea-tabbar-h, 0px\) \+ var\(--ea-dock-h, 0px\)\);/);
    // The players column's own scroll ends above the same lane.
    expect(css.split('- 200px - var(--ea-dock-h, 0px))').length - 1).toBe(2);
  });
});
