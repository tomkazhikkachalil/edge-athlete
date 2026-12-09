'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import SectionInfo from '@/components/SectionInfo';
import { Award, ChevronDown, Hourglass, Pause, Play, RotateCcw, Save, Timer, X } from 'lucide-react';
import { useToast } from '../Toast';
import NumberWheel from '@/components/golf/NumberWheel';
import { haptic } from '@/lib/haptics';
import { armBell, ringBell } from '@/lib/activities/record/bell';
import { formatElapsed, formatSetLine, setHasData } from '@/lib/workouts/summary';
import { formatHold, holdRecord, type ExerciseBests } from '@/lib/workouts/prs';
import type { EntryExercise } from '@/lib/workouts/entries';
import {
  addRestPreset,
  describeTarget,
  isValidRestSeconds,
  joinRest,
  parseRestPresets,
  removeRestPreset,
  restPresetChips,
  splitRest,
  restElapsedS,
  restPhase,
  restTargetReached,
  startRest,
  stopRest,
  clampStopwatchTargetS,
  STOPWATCH_LEAD_IN_MS,
  STOPWATCH_TARGET_DEFAULT_S,
  stopwatchDisplayS,
  stopwatchElapsedMs,
  stopwatchLeadInLeftS,
  stopwatchReset,
  stopwatchSettle,
  stopwatchStart,
  stopwatchStop,
  stopwatchTarget,
  type RestTimer,
  type SetTarget,
  type Stopwatch,
  type StopwatchMode,
} from '@/lib/workouts/rest';
import {
  readRestPresets,
  readRestTarget,
  readStopwatchLeadIn,
  readStopwatchMode,
  readStopwatchTarget,
  writeRestPresets,
  writeRestTarget,
  writeStopwatchLeadIn,
  writeStopwatchMode,
  writeStopwatchTarget,
} from '@/lib/workouts/timer-prefs';

// ── The bottom control bar (workout screen PR 4, Oct 12 2026) ───────────────
// Tom: "a small control bar at the bottom of the workout screen with Rest …
// and Stopwatch … Rest and stopwatch times do not pause the main workout
// timer." The recorder's bottom-bar recipe (RecorderControls): fixed, above
// the safe area; the screen owns its bottom edge (tab-bar.ts). The rules are
// rest.ts (pure); this renders them and ticks once a second in a leaf.
//
// Rest: tap starts; marking ANY set complete ends it and writes the seconds
// to that set (the editor does the write); tap again stops it and HOLDS the
// value for the next completed set. The target (a device preference) buzzes
// where the phone can (Android; iOS has no web vibration) and shows one
// toast. Stopwatch: Start / Stop / Reset; "Save to set" writes whole seconds
// into the target set's duration.
//
// The rest's colour (Rest timer round, Oct 22 2026 — rest.ts restPhase):
// PURPLE from the moment the rest starts (never red at the start), YELLOW
// five seconds before the target, RED at the target, FLASHING red from five
// seconds after; the tap that ends the rest resets it all. With the target
// Off the rest is purple throughout — still timed, still counted.
//
// The stopwatch dial's geometry (the redesign, Dec 8 2026): 60 ticks, an arc of radius 82 in a 208 box.
const DIAL_TICKS = Array.from({ length: 60 }, (_, i) => i);
const DIAL_R = 82;
const DIAL_C = 2 * Math.PI * DIAL_R;

// The rest target is a PANEL (Rest timer round, Oct 22 2026 — Tom: "the same
// kind of popup as the stopwatch, with the same smooth transition"): always
// mounted, its height animates, the bar's measured height carries the
// clearance; opening it closes the stopwatch's and vice versa. It opens on
// the two wheels — minutes, and seconds by five (the golf NumberWheel with a
// `step`) — Use for this workout sets the target, Save as preset keeps it on
// the device (rest.ts rules, timer-prefs.ts storage); the chips are the
// athlete's saved times ONLY (no built-in presets), each with a remove; Off
// keeps timing and counting every rest with no target.
//
// Stopwatch additions (Oct 23 2026, Tom): a 3-2-1 LEAD-IN before the clock
// starts (a device switch; it never counts), a COUNT-DOWN mode from a target
// set with the rest picker's wheels that stops itself at zero with the round
// timer's bell and a buzz (Save to set records the time actually held), the
// live time on the bar's button while the panel is closed, and the rest
// interplay — starting the stopwatch ends a running rest (held for the next
// completed set), and Save to set starts a rest when a rest target is set
// (never when Off). The screen stays awake through the whole live workout
// (the editor's useWakeLock), the stopwatch included.
//
// The bar takes its own space (Tom, Oct 13 2026 — the open stopwatch covered
// the Add buttons at the foot of the list): its MEASURED height is published
// as `--ea-workout-bar-h` on <html> (the TabBar recipe), the editor's bottom
// clearance reads it with a transition, and the stopwatch panel animates its
// height in place instead of mounting — so the content slides up and settles
// back, and nothing is ever under the bar or the home indicator.

interface Props {
  exercises: EntryExercise[];
  rest: RestTimer;
  onRest: (next: RestTimer) => void;
  stopwatch: Stopwatch;
  onStopwatch: (next: Stopwatch) => void;
  lastEditedClientId: string | null;
  onSaveStopwatch: (target: SetTarget, elapsedMs: number) => void;
  /** The athlete's bests before this session (the editor's one read) — a saved hold longer than its best is a New PR (Oct 23 2026); null while unknown. */
  historyBests?: ReadonlyMap<string, ExerciseBests> | null;
  /** 'bar' (default): the pinned bottom bar. 'side' (a large screen, the redesign Dec 8 2026): a panel in the page's right column —
   *  not fixed, so it publishes no bar height; `header` (the clock) sits above the keys, `footer` (Finish) under them. */
  layout?: 'bar' | 'side';
  header?: ReactNode;
  footer?: ReactNode;
}

function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, intervalMs]);
  return now;
}

export default function WorkoutControls({ exercises, rest, onRest, stopwatch, onStopwatch, lastEditedClientId, onSaveStopwatch, historyBests = null, layout = 'bar', header, footer }: Props) {
  const { showNotice } = useToast();
  const [targetS, setTargetS] = useState<number | null>(() => readRestTarget());
  const [targetOpen, setTargetOpen] = useState(false);
  const [savedPresets, setSavedPresets] = useState<number[]>(() => readRestPresets(parseRestPresets));
  const [customMin, setCustomMin] = useState(0);
  const [customSec, setCustomSec] = useState(0);
  const customS = joinRest(customMin, customSec);
  const [stopwatchOpen, setStopwatchOpen] = useState(false);
  const [pickTarget, setPickTarget] = useState(false);
  const [chosenTarget, setChosenTarget] = useState<SetTarget | null>(null);
  const running = rest.startedAt !== null || stopwatch.runningSince !== null;
  // A quarter-second tick while the stopwatch runs (the bell at zero, the lead-in); the rest keeps its second.
  const now = useNow(running, stopwatch.runningSince !== null ? 250 : 1000);
  const [leadIn, setLeadIn] = useState<boolean>(() => readStopwatchLeadIn());
  // The last Save to set's record: a New PR pill (cleared by the next start), or "Longest so far" for a first hold.
  const [savedPr, setSavedPr] = useState<{ kind: 'pr' | 'baseline'; name: string; seconds: number } | null>(null);
  const [targetWheels, setTargetWheels] = useState(false);
  const [swMin, setSwMin] = useState(1);
  const [swSec, setSwSec] = useState(0);
  const restS = restElapsedS(rest, now);
  const reached = restTargetReached(rest, targetS, now);
  const phase = restPhase(rest, targetS, now);
  // The colours are the phase's (`.ea-gym-rest[data-workout-rest-phase]`, globals.css); only the flash is a class.
  const restClass = phase === 'overdue' ? 'animate-pulse' : '';
  // How far the key has filled: toward the target while it runs; full with the target Off, and from the target on.
  const restFillPct = rest.startedAt === null ? 0 : targetS ? Math.min(100, Math.round((restS / targetS) * 100)) : 100;
  const side = layout === 'side';
  // The two panels are sheets (the redesign, Dec 8 2026): on a phone the bar itself becomes the sheet while one is open
  // (22 px top corners, the page behind dimmed); a short screen scrolls the sheet's body, never the bar's keys.
  const sheetOpen = targetOpen || stopwatchOpen;
  const sheetBody = `ea-mech-scroll overflow-y-auto overscroll-contain px-1 pt-2 ${side ? 'max-h-[max(16rem,calc(100vh-26rem))]' : 'max-h-[calc(100vh-11rem)]'}`;
  // The alert, once per rest.
  const alertedForRef = useRef<number | null>(null);
  useEffect(() => {
    if (!reached || rest.startedAt === null || alertedForRef.current === rest.startedAt) return;
    alertedForRef.current = rest.startedAt;
    haptic();
    showNotice('Rest is up', targetS ? `${formatElapsed(targetS)} — next set.` : undefined);
  }, [reached, rest.startedAt, targetS, showNotice]);

  // The measured height → `--ea-workout-bar-h` (the TabBar recipe): the editor's clearance follows the bar as it grows and shrinks.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const el = rootRef.current;
    if (!el) return;
    // In the side column the controls are in the page's flow: nothing is pinned, so there is no bar to clear.
    const update = () => root.style.setProperty('--ea-workout-bar-h', side ? '0px' : `${el.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--ea-workout-bar-h');
    };
  }, [side]);

  const swMs = stopwatchElapsedMs(stopwatch, now);
  const leadLeft = stopwatchLeadInLeftS(stopwatch, now);
  const swShownS = stopwatchDisplayS(stopwatch, now);
  // The dial's arc: the second hand while counting up, the share of the target while counting down.
  const dialFrac = stopwatch.mode === 'down' && stopwatch.targetMs ? Math.min(1, swMs / stopwatch.targetMs) : (swMs % 60_000) / 60_000;
  const swTargetS = stopwatch.targetMs !== null ? Math.round(stopwatch.targetMs / 1000) : STOPWATCH_TARGET_DEFAULT_S;
  // The mode and the target are device preferences carried on the session's stopwatch while it runs: seed them once.
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current || stopwatch.targetMs !== null) return;
    seededRef.current = true;
    onStopwatch({ ...stopwatch, mode: readStopwatchMode(), targetMs: (readStopwatchTarget() ?? STOPWATCH_TARGET_DEFAULT_S) * 1000 });
  }, [stopwatch, onStopwatch]);
  // A count-down at its target stops itself — the bell, a buzz, a notice — once.
  const settledForRef = useRef<number | null>(null);
  useEffect(() => {
    if (stopwatch.runningSince === null) return;
    const settled = stopwatchSettle(stopwatch, now);
    if (settled === stopwatch || settledForRef.current === stopwatch.runningSince) return;
    settledForRef.current = stopwatch.runningSince;
    onStopwatch(settled);
    ringBell('end');
    haptic();
    showNotice('Time', `${formatElapsed(Math.round(settled.accumulatedMs / 1000))} held — save it to the set.`);
  }, [now, stopwatch, onStopwatch, showNotice]);
  const setMode = (mode: StopwatchMode) => {
    writeStopwatchMode(mode);
    onStopwatch({ ...stopwatch, mode });
  };
  const openTargetWheels = () => {
    setSwMin(Math.min(10, Math.floor(swTargetS / 60)));
    setSwSec((swTargetS % 60) - ((swTargetS % 60) % 5));
    setTargetWheels(true);
  };
  const setSwTarget = () => {
    const seconds = clampStopwatchTargetS(joinRest(swMin, swSec));
    writeStopwatchTarget(seconds);
    onStopwatch({ ...stopwatch, targetMs: seconds * 1000 });
    setTargetWheels(false);
  };
  const toggleLeadIn = () => {
    const next = !leadIn;
    writeStopwatchLeadIn(next);
    setLeadIn(next);
  };
  // Start: the bell is armed inside the tap (browsers allow sound only after a gesture), a running rest ends (held for the next set), the lead-in runs when on.
  const startStopwatch = () => {
    const at = Date.now();
    setSavedPr(null);
    armBell();
    if (rest.startedAt !== null) onRest(stopRest(rest, at));
    onStopwatch(stopwatchStart(stopwatch, at, leadIn ? STOPWATCH_LEAD_IN_MS : 0));
  };
  const autoTarget = stopwatchTarget(exercises, lastEditedClientId);
  const target = chosenTarget && exercises.some(e => e.clientId === chosenTarget.clientId && e.sets[chosenTarget.setIndex]) ? chosenTarget : autoTarget;
  const targetLabel = describeTarget(exercises, target);

  const setTarget = (s: number | null) => {
    writeRestTarget(s);
    setTargetS(s);
    setTargetOpen(false);
  };
  // One panel at a time: the rest target or the stopwatch takes the space.
  const toggleTargetPanel = () => {
    if (targetOpen) {
      setTargetOpen(false);
      return;
    }
    const from = splitRest(targetS ?? 90);
    setCustomMin(Math.min(10, from.minutes));
    setCustomSec(from.seconds - (from.seconds % 5));
    setStopwatchOpen(false);
    setTargetOpen(true);
  };
  const toggleStopwatchPanel = () => {
    setTargetOpen(false);
    setStopwatchOpen(o => !o);
  };
  const chips = restPresetChips(savedPresets);
  const savePreset = (s: number) => {
    const next = addRestPreset(savedPresets, s);
    writeRestPresets(next);
    setSavedPresets(next);
  };
  const removePreset = (s: number) => {
    const next = removeRestPreset(savedPresets, s);
    writeRestPresets(next);
    setSavedPresets(next);
  };

  return (
    <>
      {/* The dim behind an open sheet (a phone): a tap on it closes the sheet. Pointer-only; the sheet's own Close key is the keyboard and screen-reader way. */}
      {!side && sheetOpen && (
        <div className="ea-gym-dim fixed inset-0 z-40" aria-hidden="true" onClick={() => { setTargetOpen(false); setStopwatchOpen(false); }} data-workout-sheet-dim="" />
      )}
      <div ref={rootRef} className={side ? 'ea-gym-panel rounded-2xl p-3' : `${sheetOpen ? 'ea-gym-sheet' : 'ea-gym-bar'} fixed inset-x-0 bottom-0 z-40 px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]`} data-workout-controls={rest.startedAt !== null ? 'resting' : rest.heldS !== null ? 'rest-held' : 'idle'} data-workout-controls-layout={layout}>
        <div className={side ? 'flex flex-col gap-3' : 'mx-auto max-w-md'}>
          {side && header && <div className="flex">{header}</div>}
          {/* The rest target panel (Oct 22 2026): the stopwatch panel's recipe — always mounted, its height animates, inert while closed. */}
          <div
            className={`overflow-hidden transition-[max-height,opacity] duration-200 ease-out ${side ? 'order-last' : ''} ${targetOpen ? 'max-h-[44rem] opacity-100 mb-2' : 'max-h-0 opacity-0'}`}
            aria-hidden={!targetOpen}
            data-workout-rest-target-open={targetOpen ? 'true' : 'false'}
          >
            <div className={`${sheetBody} pb-1`} data-workout-rest-target-panel="" {...(targetOpen ? {} : { inert: true })}>
              <SectionInfo
                as="p"
                heading="Rest target"
                headingClassName="text-lg font-bold"
                trailing={
                  <button type="button" onClick={() => setTargetOpen(false)} className="ea-gym-key inline-flex h-11 w-11 items-center justify-center rounded-full" aria-label="Close the rest target" data-workout-rest-target-close="">
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                }
              >
                <p>Purple while you rest, yellow five seconds before the target, red when it is up — with a buzz where your phone allows it (Android; iPhones do not vibrate from a web app) and a short notice. Off still times every rest. The target is kept on this phone for your next workouts.</p>
              </SectionInfo>
              {/* Two drums: the wheel in a well, the selected band, round − and + keys under it (`.ea-gym-drum`, globals.css — the golf wheel itself is untouched). */}
              <div className="mt-2 flex items-start justify-center gap-4" data-workout-rest-custom-panel="">
                <div className="ea-gym-drum"><NumberWheel label="Minutes" min={0} max={10} value={customMin} defaultValue={1} onChange={setCustomMin} tone="brand" disabled={!targetOpen} /></div>
                <div className="ea-gym-drum"><NumberWheel label="Seconds" min={0} max={55} step={5} value={customSec} defaultValue={30} onChange={setCustomSec} tone="brand" format={v => String(v).padStart(2, '0')} disabled={!targetOpen} /></div>
              </div>
              <p className="ea-mech-micro mt-2 text-center" data-workout-rest-custom-value={customS}>
                {isValidRestSeconds(customS) ? `Rest ${formatElapsed(customS)}` : 'At least 5 seconds'}
              </p>
              <p className="ea-mech-micro mt-3">Presets</p>
              <div className="mt-2 flex flex-wrap items-center gap-2" data-workout-rest-presets={chips.length}>
                {chips.map(chip => (
                  <div key={chip.seconds} className="relative">
                    <button type="button" onClick={() => setTarget(chip.seconds)} aria-pressed={targetS === chip.seconds} className="ea-gym-key ea-mech-readout min-h-[44px] rounded-full px-4 text-sm" data-workout-rest-preset={chip.seconds} data-workout-rest-preset-saved="true">
                      {formatElapsed(chip.seconds)}
                    </button>
                    <button type="button" onClick={() => removePreset(chip.seconds)} className="ea-gym-key absolute -right-1.5 -top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full" data-tone="plain" aria-label={`Remove the ${formatElapsed(chip.seconds)} preset`} data-workout-rest-preset-remove={chip.seconds}>
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
                {chips.length === 0 && <p className="text-xs" style={{ color: 'var(--mech-label)' }} data-workout-rest-presets-empty="">Save a time above to keep it here.</p>}
                {/* "+ Save": the drums' time becomes a preset and the target (the old "Save as preset"). */}
                <button
                  type="button"
                  onClick={() => {
                    if (!isValidRestSeconds(customS)) return;
                    savePreset(customS);
                    setTarget(customS);
                  }}
                  disabled={!isValidRestSeconds(customS)}
                  className="ea-gym-dashed inline-flex min-h-[44px] items-center gap-1 rounded-full px-4 text-sm font-semibold disabled:opacity-50"
                  aria-label={`Save ${formatElapsed(customS)} as a preset`}
                  data-workout-rest-custom-save=""
                >
                  + Save
                </button>
              </div>
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={() => setTarget(null)} aria-pressed={targetS === null} className="ea-gym-key min-h-[48px] rounded-[14px] px-6 text-sm font-semibold" data-workout-rest-preset="off">
                  Off
                </button>
                {/* "Set target" (was "Use for this workout"): the target is kept on this phone for later workouts too, and the old label promised less. */}
                <button
                  type="button"
                  onClick={() => { if (isValidRestSeconds(customS)) setTarget(customS); }}
                  disabled={!isValidRestSeconds(customS)}
                  className="ea-gym-cta min-h-[48px] flex-1 rounded-[14px] px-3 text-base font-semibold"
                  data-workout-rest-custom-use=""
                >
                  Set target
                </button>
              </div>
            </div>
          </div>
          {/* Always mounted; its height animates (max-height works on the iOS 15 floor) so the bar's measured height — and the clearance above it — slide rather than jump. */}
          <div
            className={`overflow-hidden transition-[max-height,opacity] duration-200 ease-out ${side ? 'order-last' : ''} ${stopwatchOpen ? 'max-h-[44rem] opacity-100 mb-2' : 'max-h-0 opacity-0'}`}
            aria-hidden={!stopwatchOpen}
            data-workout-stopwatch-open={stopwatchOpen ? 'true' : 'false'}
          >
            <div className={sheetBody} data-workout-stopwatch-panel="" {...(stopwatchOpen ? {} : { inert: true })}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-lg font-bold">Stopwatch</p>
                <button type="button" onClick={() => setStopwatchOpen(false)} className="ea-gym-key inline-flex h-11 w-11 items-center justify-center rounded-full" aria-label="Close the stopwatch" data-workout-stopwatch-close="">
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              {stopwatch.mode === 'down' && targetWheels ? (
                /* Choosing the count-down's time: the drums take the dial's place. */
                <div className="mt-2" data-workout-stopwatch-target-wheels="">
                  <div className="flex items-start justify-center gap-4">
                    <div className="ea-gym-drum"><NumberWheel label="Minutes" min={0} max={10} value={swMin} defaultValue={1} onChange={setSwMin} tone="brand" /></div>
                    <div className="ea-gym-drum"><NumberWheel label="Seconds" min={0} max={55} step={5} value={swSec} defaultValue={0} onChange={setSwSec} tone="brand" format={v => String(v).padStart(2, '0')} /></div>
                  </div>
                  <button type="button" onClick={setSwTarget} className="ea-gym-cta mt-3 min-h-[48px] w-full rounded-[14px] px-3 text-base font-semibold" data-workout-stopwatch-target-set="">
                    Count down from {formatElapsed(clampStopwatchTargetS(joinRest(swMin, swSec)))}
                  </button>
                </div>
              ) : (
                <>
                  {/* The dial: 60 ticks (12 heavier), an arc for the progress with a marker at its end, the time in the centre. */}
                  <div className="ea-gym-dial ea-gym-well relative mx-auto mt-1 rounded-full">
                    <svg viewBox="0 0 208 208" className="absolute inset-0 h-full w-full" aria-hidden="true" focusable="false">
                      {DIAL_TICKS.map(i => (
                        <line key={i} x1="104" y1={i % 5 === 0 ? 10 : 12} x2="104" y2="18" transform={`rotate(${i * 6} 104 104)`} stroke={i % 5 === 0 ? 'var(--mech-text-soft)' : 'var(--mech-tick)'} strokeWidth={i % 5 === 0 ? 2 : 1} strokeLinecap="round" />
                      ))}
                      <circle cx="104" cy="104" r={DIAL_R} fill="none" stroke="var(--gym-track)" strokeWidth="4" />
                      <circle cx="104" cy="104" r={DIAL_R} fill="none" stroke="var(--mech-selected-border)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${dialFrac * DIAL_C} ${DIAL_C}`} transform="rotate(-90 104 104)" />
                      <circle cx="104" cy={104 - DIAL_R} r="5" fill="var(--mech-accent-light)" transform={`rotate(${dialFrac * 360} 104 104)`} />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      {/* The lead-in's 3 · 2 · 1, else the remaining time counting down, else the elapsed time. */}
                      <span className="ea-mech-readout text-[46px] leading-none" style={leadLeft !== null ? { color: 'var(--mech-accent-light)' } : undefined} data-workout-stopwatch-time="" data-workout-stopwatch-leadin-left={leadLeft ?? ''}>
                        {leadLeft !== null ? String(leadLeft) : formatElapsed(swShownS)}
                      </span>
                      <span className="ea-mech-micro mt-2">{stopwatch.mode === 'down' ? 'Count down' : 'Count up'}</span>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-center gap-5">
                    <button type="button" onClick={() => onStopwatch(stopwatchReset(stopwatch))} disabled={swMs === 0 && stopwatch.runningSince === null} className="ea-gym-key inline-flex h-12 w-12 items-center justify-center rounded-full" aria-label="Reset the stopwatch" data-workout-stopwatch-reset="">
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => (stopwatch.runningSince !== null ? onStopwatch(stopwatchStop(stopwatch, Date.now())) : startStopwatch())} className="ea-gym-cta inline-flex h-[72px] w-[72px] items-center justify-center rounded-full" aria-label={stopwatch.runningSince !== null ? 'Stop the stopwatch' : 'Start the stopwatch'} data-workout-stopwatch-toggle={stopwatch.runningSince !== null ? 'running' : 'stopped'}>
                      {stopwatch.runningSince !== null ? <Pause className="w-6 h-6" aria-hidden="true" /> : <Play className="w-6 h-6" aria-hidden="true" />}
                    </button>
                    {/* The 3·2·1 lead-in: a gold ring and gold text when on — and the word, so it is never the colour alone. */}
                    <button type="button" onClick={toggleLeadIn} aria-pressed={leadIn} aria-label="3·2·1 lead-in" data-tone="gold" className="ea-gym-key inline-flex h-12 w-12 flex-col items-center justify-center rounded-full" data-workout-stopwatch-leadin={leadIn ? 'on' : 'off'}>
                      <span className="ea-mech-readout text-[11px] leading-3" style={{ color: 'inherit' }}>3·2·1</span>
                      <span className="text-[9px] leading-3">{leadIn ? 'on' : 'off'}</span>
                    </button>
                  </div>
                </>
              )}
              {/* Count up or down (a segmented control); the count-down's time opens the drums. */}
              <div className="mt-3 flex items-center gap-2" data-workout-stopwatch-mode={stopwatch.mode}>
                <div className="ea-gym-well flex h-12 min-w-0 flex-1 gap-1 rounded-full p-1" role="group" aria-label="Count up or down">
                  <button type="button" onClick={() => setMode('up')} aria-pressed={stopwatch.mode === 'up'} className="ea-gym-seg min-w-0 flex-1 rounded-full px-2 text-sm font-semibold" data-workout-stopwatch-mode-set="up">
                    Count up
                  </button>
                  <button type="button" onClick={() => setMode('down')} aria-pressed={stopwatch.mode === 'down'} className="ea-gym-seg min-w-0 flex-1 rounded-full px-2 text-sm font-semibold" data-workout-stopwatch-mode-set="down">
                    Count down
                  </button>
                </div>
                {stopwatch.mode === 'down' && (
                  <button type="button" onClick={() => (targetWheels ? setTargetWheels(false) : openTargetWheels())} aria-pressed={targetWheels} className="ea-gym-key ea-mech-readout inline-flex h-12 shrink-0 items-center rounded-full px-4 text-sm" aria-label="Count down from" data-workout-stopwatch-target-time={swTargetS}>
                    from {formatElapsed(swTargetS)}
                  </button>
                )}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button type="button" onClick={() => setPickTarget(true)} disabled={!target} className="ea-gym-key flex min-h-[48px] min-w-0 flex-1 items-center justify-between gap-2 rounded-[14px] px-3 text-sm" aria-label="Choose the set to save to" data-workout-stopwatch-target={target ? `${target.clientId}:${target.setIndex}` : ''}>
                  <span className="truncate">{targetLabel ?? 'Add an exercise first'}</span>
                  <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!target || swMs < 1000) return;
                    const at = Date.now();
                    // Longest hold (Oct 23 2026): a saved time against the athlete's best before this session and this session's earlier sets.
                    const exercise = exercises.find(e => e.clientId === target.clientId);
                    const seconds = Math.max(1, Math.round(swMs / 1000));
                    const record = exercise ? holdRecord(historyBests, exercises, exercise, seconds) : 'no';
                    if (exercise && record !== 'no') {
                      setSavedPr({ kind: record, name: exercise.name, seconds });
                      if (record === 'pr') showNotice('New PR', `${exercise.name} · longest hold ${formatHold(seconds)}`);
                    }
                    onSaveStopwatch(target, swMs);
                    onStopwatch(stopwatchReset(stopwatch));
                    // A set picked by hand is for ONE save: the next target is the rule's again (the first open set), never the same set twice.
                    setChosenTarget(null);
                    // The auto-rest (Tom): a rest target set → the rest starts; Off → nothing.
                    if (targetS !== null) onRest(startRest(rest, at));
                  }}
                  disabled={!target || swMs < 1000}
                  className="ea-gym-cta inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-[14px] px-4 text-sm font-semibold"
                  data-workout-stopwatch-save=""
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  Save to set
                </button>
              </div>
              {savedPr && (
                <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold tabular-nums" style={{ color: savedPr.kind === 'pr' ? 'var(--mech-gold-text)' : 'var(--mech-label)' }} data-workout-stopwatch-pr={savedPr.kind}>
                  <Award className="w-3.5 h-3.5" aria-hidden="true" />
                  {savedPr.kind === 'pr' ? `New PR · ${savedPr.name} · ${formatHold(savedPr.seconds)}` : `Longest so far · ${savedPr.name} · ${formatHold(savedPr.seconds)}`}
                </p>
              )}
            </div>
          </div>
          <div className={`flex gap-2 ${side ? 'flex-wrap' : ''}`}>
            {/* Rest: a toggle; the number shows while resting or held; a long-press (or the chip) sets the target.
                The key fills from the left toward the target (the redesign, Dec 8 2026); with the target Off it is full. */}
            <button
              type="button"
              onClick={() => onRest(rest.startedAt !== null ? stopRest(rest, Date.now()) : startRest(rest, Date.now()))}
              onContextMenu={e => {
                e.preventDefault();
                toggleTargetPanel();
              }}
              aria-pressed={rest.startedAt !== null}
              className={`ea-gym-rest inline-flex min-h-[56px] min-w-0 flex-1 items-center justify-center rounded-full px-3 text-base font-semibold ${restClass}`}
              data-workout-rest={rest.startedAt !== null ? 'running' : rest.heldS !== null ? 'held' : 'idle'}
              data-workout-rest-phase={phase}
            >
              <span data-rest-fill="" style={{ width: `${restFillPct}%` }} aria-hidden="true" />
              <span data-rest-face="" className="inline-flex min-w-0 items-center gap-2">
                <Hourglass className="w-4 h-4 shrink-0" aria-hidden="true" />
                {rest.startedAt !== null ? (
                  <span className="ea-mech-readout" style={{ color: 'inherit' }} data-workout-rest-time="">{formatElapsed(restS)}</span>
                ) : rest.heldS !== null ? (
                  <span className="truncate tabular-nums" data-workout-rest-time="">Rest {formatElapsed(rest.heldS)} · next set</span>
                ) : (
                  'Rest'
                )}
              </span>
            </button>
            <button type="button" onClick={toggleTargetPanel} aria-pressed={targetOpen} className="ea-gym-well ea-gym-chip inline-flex h-14 w-16 shrink-0 flex-col items-center justify-center rounded-[14px]" aria-label="Rest target" data-workout-rest-target={targetS ?? 'off'} data-chip-label="target">
              {/* The chip's text is the time alone; its tiny "target" label is drawn from data-chip-label (globals.css). */}
              <span className="ea-mech-readout text-sm">{targetS ? formatElapsed(targetS) : 'Off'}</span>
            </button>
            <button type="button" onClick={toggleStopwatchPanel} aria-pressed={stopwatchOpen} className={`ea-gym-key inline-flex min-h-[56px] min-w-0 items-center justify-center gap-2 rounded-full px-4 text-base font-semibold ${side ? 'w-full' : 'flex-1'}`} data-tone="plain" data-on={stopwatch.runningSince !== null ? '' : undefined} data-workout-stopwatch={stopwatch.runningSince !== null ? 'running' : swMs > 0 ? 'stopped' : 'idle'}>
              <Timer className="w-4 h-4 shrink-0" aria-hidden="true" />
              {stopwatch.runningSince !== null || swMs > 0 ? <span className="ea-mech-readout" style={{ color: 'inherit' }} data-workout-stopwatch-button-time="">{leadLeft !== null ? String(leadLeft) : formatElapsed(swShownS)}</span> : 'Stopwatch'}
            </button>
          </div>
          {side && footer}
        </div>
      </div>

      {pickTarget && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" role="dialog" aria-modal="true" aria-label="Save the stopwatch to">
          <button type="button" className="absolute inset-0" aria-label="Dismiss" onClick={() => setPickTarget(false)} />
          <div className="relative max-h-[70vh] w-full overflow-y-auto rounded-t-2xl bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" data-workout-stopwatch-picker="">
            <p className="text-base font-bold text-primary">Save the time to</p>
            <ul className="mt-2 space-y-1">
              {exercises.flatMap(e =>
                e.sets.map((s, i) => (
                  <li key={`${e.clientId}:${i}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setChosenTarget({ clientId: e.clientId, setIndex: i });
                        setPickTarget(false);
                      }}
                      className="ea-interactive flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 text-left text-sm text-primary"
                      data-workout-stopwatch-pick={`${e.clientId}:${i}`}
                    >
                      <span className="truncate">{e.name} · {e.groupId ? 'round' : 'set'} {i + 1}</span>
                      {/* What the set holds now, so a filled set is recognisable before its time is replaced. */}
                      {setHasData(s) ? <span className="shrink-0 text-xs text-muted tabular-nums">{formatSetLine(s)}</span> : null}
                    </button>
                  </li>
                )),
              )}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
