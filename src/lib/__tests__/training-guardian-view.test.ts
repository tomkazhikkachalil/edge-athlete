import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// A guardian on their athlete's Training (Tom, Dec 11 2026): the owner's view, READ-ONLY.
// Every write behind the tab's owner buttons is the CALLER's own account (POST /api/vitals,
// /api/workouts, /api/workout-routines, the settings routes…), so a button shown to a guardian
// would write to the guardian. The split is pinned here: what is READ follows `ownerView` /
// `guardianView`; every button stays on `isOwnProfile`, and pins / tested maxes / Muscles on `isSelf`.

const src = (p: string) => fs.readFileSync(path.join(process.cwd(), 'src', p), 'utf8');

describe('a guardian reads the owner\'s Training and writes nothing', () => {
  const tab = src('components/TrainingTab.tsx');
  // The Workout page (the old workout card was removed in Task H, Dec 16 2026).
  const card = src('components/training/WorkoutPage.tsx');

  it('the guardian is a full guardian seat of THIS profile, never the athlete', () => {
    expect(tab).toContain('const guardianView = !isOwnProfile && managedProfiles.some(p => p.id === profileId);');
    expect(tab).toContain('const ownerView = isOwnProfile || guardianView;');
  });

  it('what is read follows the owner\'s side: body tiles, the body page, the not-posted mark, rest', () => {
    expect(tab).toMatch(/: ownerView\s+\? \['height', 'weight', 'age'\]/);
    expect(tab).toMatch(/<BodyDetailOverlay[\s\S]{0,160}isOwnProfile=\{ownerView\}/);
    // The not-posted mark is the workout card's (the Overview's "Recent sessions" rows left with the
    // Training tab redesign, Task A, Dec 14 2026; the Calendar's list still draws every workout as a card).
    expect(card).toContain('{!session.post_id && !session.share_decided_at && guardianView && !isOwnProfile && (');
    expect(card).toContain('const ownerSide = isOwnProfile || guardianView;');
    expect(card).toContain('ownerFacts={ownerSide}');
  });

  it('`ownerView` gates reads only: nothing that writes is opened by it', () => {
    // Four uses: its definition, the body tiles, the body page, and the weeks' window (time, volume and
    // load per week: a read, and load is built on effort, which a visitor is not shown).
    // Task F (Dec 15 2026) adds three more, all reads: the goals card is drawn (its keys are `canEdit={ownsTab}`),
    // the body view's owner side, and the weigh-ins handed to it. "Weigh in", the photos and the chart switch
    // are `isSelf={ownsTab}` inside the body view.
    expect(tab.match(/\bownerView\b/g)?.length).toBe(7);
    expect(tab).toContain('goals={ownerView ? <GoalsCard profileId={profileId} canEdit={ownsTab} reloadKey={cardEpoch} /> : null}');
    expect(tab).toMatch(/<BodyView\s+isSelf=\{ownsTab\}\s+ownerSide=\{ownerView\}/);
    expect(tab).toMatch(/return ownerView \? \(\s*<button type="button" onClick=\{\(\) => setShowActivityOverlay\(true\)\}/);
    // The guardian flag reaches only its definition, `ownerView` and the Workout page (Task D, Dec 15 2026: the
    // History list and its card left the tab), which draws the owner's facts and none of the owner's keys for it.
    const uses = tab.split('\n').filter(l => /\bguardianView\b/.test(l) && !l.trim().startsWith('//'));
    expect(uses.length).toBe(3);
    for (const l of uses) expect(/onClick|setShow|router\.push/.test(l), l).toBe(false);
  });

  it('the buttons stay the athlete\'s own', () => {
    expect(tab).toContain('useStartWorkout(isOwnProfile)');
    expect(tab).toContain('const ownsTab = !!isOwnProfile && isSelf;');
    expect(tab).toContain('useTrainingPins(profileId, isSelf)');
    // Start, the gear and Log Past Workout are the athlete's own; a guardian is offered none of them.
    expect(tab).toMatch(/onSettings=\{isOwnProfile \? \(\) => setShowTrainingSettings\(true\) : undefined\}/);
    expect(tab).toMatch(/\{isOwnProfile && \(\s*<button\s+type="button"\s+onClick=\{\(\) => setShowStartSheet\(true\)\}/);
    // Log Past Workout is the "+" on the Calendar's selected day: the athlete on their own tab only.
    expect(tab).toContain('canLog={ownsTab}');
    const page = src('components/training/WorkoutPage.tsx');
    expect(page).toMatch(/\{isOwnProfile && \(\s*<button type="button" onClick=\{\(\) => setMenu\(v => !v\)\}/);
    expect(page).toContain('{isOwnProfile && entries.length > 0 && (');
    expect(page).toContain('!session.post_id && !session.share_decided_at && guardianView && !isOwnProfile && (');
    // The card: the owner's row of actions and the Finish-posting button never follow the guardian flag.
    expect(card).toContain('{!session.post_id && !session.share_decided_at && isOwnProfile && (');
    // (The props line names every prop; it is not a use.)
    const guardianLines = card.split('\n').filter(l => /\bguardianView\b/.test(l) && !l.includes('guardianView = false'));
    for (const l of guardianLines) expect(/onClick|onEdit|onShare\(|onDeleted|fetch\(/.test(l), l).toBe(false);
  });
});
