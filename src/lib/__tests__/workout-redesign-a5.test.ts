import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { EFFORT_BAR_COUNT, effortBand, effortBarHeight, effortName } from '../workouts/effort';
import { exerciseSummaryLine, splitUnit } from '../workouts/summary';
import type { EntryExercise } from '../workouts/entries';

// The gym workout redesign (Tom's spec, Dec 8 2026), Task A parts A5 and A6:
// the finish summary's effort bars, the preview's switch and slide, and the
// post card's "Sets" lines.

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const set = (over: Partial<EntryExercise['sets'][number]> = {}): EntryExercise['sets'][number] => ({
  setNumber: 1, reps: null, weight: null, weightUnit: null, durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [], ...over,
});

describe('the effort bars (A5)', () => {
  it('names every value: 1–2 Very easy, 3–4 Easy, 5–6 Moderate, 7–8 Hard, 9 Very hard, 10 Max', () => {
    expect(Array.from({ length: EFFORT_BAR_COUNT }, (_, i) => effortName(i + 1))).toEqual([
      'Very easy', 'Very easy', 'Easy', 'Easy', 'Moderate', 'Moderate', 'Hard', 'Hard', 'Very hard', 'Max',
    ]);
  });
  it('bands: 1–4 green, 5–7 amber, 8–10 red', () => {
    expect([1, 4].map(effortBand)).toEqual(['good', 'good']);
    expect([5, 7].map(effortBand)).toEqual(['warn', 'warn']);
    expect([8, 10].map(effortBand)).toEqual(['bad', 'bad']);
  });
  it('the bars rise from 1 to 10', () => {
    const heights = Array.from({ length: EFFORT_BAR_COUNT }, (_, i) => effortBarHeight(i + 1));
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan(heights[i - 1]);
  });
  it('the control keeps the shared chips\' contract: a radiogroup, data-effort, data-finish-effort, the chosen one again clears', () => {
    const bars = read('src/components/workouts/ui/EffortBars.tsx');
    expect(bars).toMatch(/role="radiogroup"/);
    expect(bars).toMatch(/role="radio"/);
    expect(bars).toMatch(/aria-checked=\{value === n\}/);
    expect(bars).toMatch(/data-effort=\{n\}/);
    expect(bars).toMatch(/data-finish-effort=\{value \?\? ''\}/);
    expect(bars).toMatch(/onChange\(value === n \? null : n\)/);
    // Never the colour alone: the value and its name are written.
    expect(bars).toMatch(/`\$\{value\} · \$\{effortName\(value\)\}`/);
    // The shared control is untouched and the activities keep it.
    expect(read('src/components/activities/EffortChips.tsx')).not.toMatch(/ea-gym/);
    expect(read('src/components/workouts/FinishFlow.tsx')).toMatch(/<EffortBars value=\{effort\} onChange=\{onEffort\} \/>/);
  });
});

describe('the finish summary and the preview (A5, A6)', () => {
  const flow = read('src/components/workouts/FinishFlow.tsx');
  it('the summary: no "Nice work", the private row is marked, Edit workout is a named pencil key, Continue is pinned', () => {
    expect(flow).not.toMatch(/Nice work|the damage/);
    expect(flow).toMatch(/Workout complete/);
    expect(flow).toMatch(/<Lock className="h-4 w-4" aria-hidden="true" \/>\s*<span className="ea-mech-micro">Only you<\/span>/);
    expect(flow).toMatch(/aria-label="Edit workout" data-finish-edit-workout=""/);
    expect(flow).toMatch(/data-finish-continue=""/);
  });
  it('the preview: Edit and Delete are named icon keys in the header; the slide posts ON and saves OFF, on the same hook', () => {
    expect(flow).toMatch(/aria-label="Edit" data-finish-edit=""/);
    expect(flow).toMatch(/data-tone="danger" aria-label="Delete" data-finish-delete=""/);
    expect(flow).toMatch(/label=\{posting \? 'Slide to post' : 'Slide to save'\}/);
    expect(flow).toMatch(/onConfirm=\{posting \? onShare : onDone\}/);
    expect(flow).toMatch(/keyProps=\{\{ 'data-share-done': posting \? 'post' : 'done' \}\}/);
    expect(flow).toMatch(/\{onFeed \? 'To feed' : 'Only you'\}/);
    // OFF: the card dims and cannot be used; it is not posted.
    expect(flow).toMatch(/data-finish-preview-card=\{posting \? 'on' : 'dimmed'\} \{\.\.\.\(posting \? \{\} : \{ inert: true \}\)\}/);
  });
  it('no colour is written at a call site', () => {
    for (const f of ['FinishFlow', 'WorkoutPostCard', 'ui/EffortBars']) expect(read(`src/components/workouts/${f}.tsx`), f).not.toMatch(/#[0-9a-fA-F]{6}\b/);
  });
});

describe('one line per exercise on a post (A6)', () => {
  it('every set the same: "3 × 5 · 105"; kg is written, lbs is not', () => {
    const same = [1, 2, 3].map(n => set({ setNumber: n, reps: 5, weight: 105, weightUnit: 'lbs' }));
    expect(exerciseSummaryLine(same)).toBe('3 × 5 · 105');
    expect(exerciseSummaryLine(same.map(s => ({ ...s, weight: 60, weightUnit: 'kg' as const })))).toBe('3 × 5 · 60 kg');
    expect(exerciseSummaryLine([set({ reps: 12 }), set({ reps: 12 })])).toBe('2 × 12');
  });
  it('sets that differ: the count and the heaviest set', () => {
    expect(exerciseSummaryLine([set({ reps: 5, weight: 100, weightUnit: 'lbs' }), set({ reps: 3, weight: 115, weightUnit: 'lbs' }), set({ reps: 5, weight: 105, weightUnit: 'lbs' })])).toBe('3 sets · top 3 × 115');
    expect(exerciseSummaryLine([set({ reps: 12 }), set({ reps: 10 })])).toBe('2 sets');
  });
  it('holds: the same time, or the longest', () => {
    expect(exerciseSummaryLine([set({ durationSeconds: 45 }), set({ durationSeconds: 45 })])).toBe('2 × 0:45');
    expect(exerciseSummaryLine([set({ durationSeconds: 45 }), set({ durationSeconds: 60 })])).toBe('2 sets · longest 1:00');
  });
  it('empty sets do not count; nothing logged is a dash; a distance is a count', () => {
    expect(exerciseSummaryLine([set({ reps: 5, weight: 105, weightUnit: 'lbs' }), set()])).toBe('1 × 5 · 105');
    expect(exerciseSummaryLine([set(), set()])).toBe('—');
    expect(exerciseSummaryLine([set({ distance: 1, distanceUnit: 'mi' })])).toBe('1 set');
  });
  it('a narrow readout: the number and its unit come apart; anything else stays whole', () => {
    expect(splitUnit('12,450 lbs')).toEqual({ value: '12,450', unit: 'lbs' });
    expect(splitUnit('5,647.2 kg')).toEqual({ value: '5,647.2', unit: 'kg' });
    expect(splitUnit('—')).toEqual({ value: '—', unit: null });
    expect(splitUnit('1h 05m')).toEqual({ value: '1h 05m', unit: null });
  });
  it('rest is never part of the line', () => {
    expect(exerciseSummaryLine([set({ reps: 5, weight: 105, weightUnit: 'lbs', restSeconds: 92 })])).toBe('1 × 5 · 105');
  });
});
