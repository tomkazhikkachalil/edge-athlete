'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Pencil, Play, Plus, Search } from 'lucide-react';
import PinSwitch from '@/components/mech/PinSwitch';
import { invalidate } from '@/lib/net/query-cache';
import { lastDoneLabel } from '@/lib/workouts/routine-preview';
import { MAX_ROUTINES, type RoutineExercise, type WorkoutRoutine } from '@/lib/workouts/routines';
import { ROUTINE_PAGE, ROUTINE_SORTS, routineColourIndex, routineCounts, routineLines, type RoutineSort } from '@/lib/workouts/routine-list';
import RoutineBuilder from './RoutineBuilder';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton } from './TrainingCard';

/**
 * Training → Routines (Training tab redesign, Task E, Dec 15 2026). The
 * athlete's own routines and theirs alone (the tab is not drawn for anyone
 * else, and the route reads only the caller's rows). "+ New routine", a
 * search, four sort keys with favourites always first, and the list read
 * twenty at a time as it scrolls. A row opens in place to the whole workout,
 * one line an exercise ("3 × 8 · 185 lbs", or "no weight"), with the
 * favourite switch (the sport picker's own), Start (the routine's start
 * screen) and Edit (the builder).
 *
 * The builder is a step: `&routine=new` or `&routine=<id>` in the address, a
 * history entry, so Back returns to the list.
 */

interface Page {
  routines: WorkoutRoutine[];
  next: number | null;
  total: number;
  count: number;
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready' };

const readRoutineParam = () => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('routine'));

export default function RoutinesView({ profileId, seed, onSeedUsed }: { profileId: string; /** "Build a routine for these": a new routine opens with these in it. */ seed?: RoutineExercise[] | null; onSeedUsed?: () => void }) {
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<RoutineSort>('all');
  const [items, setItems] = useState<WorkoutRoutine[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [total, setTotal] = useState(0);
  const [count, setCount] = useState(0);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [more, setMore] = useState<'idle' | 'loading' | 'error'>('idle');
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState('');
  // The builder: `new`, a routine's id, or the list.
  const [building, setBuilding] = useState<string | null>(() => readRoutineParam());
  const [editing, setEditing] = useState<WorkoutRoutine | null>(null);

  // The search waits for a pause in the typing: one read a word, not one a letter.
  useEffect(() => {
    const t = setTimeout(() => setQuery(typed.trim()), 250);
    return () => clearTimeout(t);
  }, [typed]);

  const pageUrl = useCallback(
    (offset: number) => `/api/workout-routines?limit=${ROUTINE_PAGE}&offset=${offset}&sort=${sort}${query ? `&q=${encodeURIComponent(query)}` : ''}`,
    [sort, query]
  );

  // The first page, again whenever the search, the sort or the list itself changes.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(pageUrl(0), { credentials: 'include', cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as Page;
        if (cancelled) return;
        setItems(body.routines ?? []);
        setNext(body.next ?? null);
        setTotal(body.total ?? 0);
        setCount(body.count ?? 0);
        setMore('idle');
        setLoad({ status: 'ready' });
      } catch {
        if (!cancelled) setLoad({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pageUrl, reloadKey]);

  const loadingMore = useRef(false);
  const loadMore = useCallback(async () => {
    if (next === null || loadingMore.current) return;
    loadingMore.current = true;
    setMore('loading');
    try {
      const res = await fetch(pageUrl(next), { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Page;
      setItems(prev => [...prev, ...(body.routines ?? []).filter(r => !prev.some(p => p.id === r.id))]);
      setNext(body.next ?? null);
      setMore('idle');
    } catch {
      setMore('error');
    } finally {
      loadingMore.current = false;
    }
  }, [next, pageUrl]);

  // The next twenty arrive as the end of the list comes into view (the key under the list does the same by hand).
  const sentinel = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || next === null || more === 'error' || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMore();
    }, { rootMargin: '200px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [next, more, loadMore]);

  // ── The builder is a step in the address ──
  const address = (routine: string | null) => `${window.location.pathname}?tab=training&view=routines${routine ? `&routine=${encodeURIComponent(routine)}` : ''}`;
  // "Build a routine for these" wrote `&routine=new` as a step before this screen was drawn (`seed` is then a
  // list, empty or not): Back from that builder goes one step back, like one opened from the list.
  const [arrivedSeeded] = useState(() => seed != null && readRoutineParam() === 'new');
  const openedHere = useRef(arrivedSeeded);
  const openBuilder = (routine: WorkoutRoutine | null) => {
    setEditing(routine);
    setBuilding(routine ? routine.id : 'new');
    openedHere.current = true;
    window.history.pushState(null, '', address(routine ? routine.id : 'new'));
  };
  const closeBuilder = () => {
    onSeedUsed?.();
    if (openedHere.current) {
      openedHere.current = false;
      window.history.back();
      return;
    }
    setBuilding(null);
    setEditing(null);
    window.history.replaceState(null, '', address(null));
  };
  const seedUsed = useRef(onSeedUsed);
  useEffect(() => {
    seedUsed.current = onSeedUsed;
  }, [onSeedUsed]);
  useEffect(() => {
    const onPop = () => {
      const at = readRoutineParam();
      openedHere.current = false;
      setBuilding(at);
      if (!at) {
        setEditing(null);
        // The exercises "Build a routine for these" offered go with the builder they opened.
        seedUsed.current?.();
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // An address that names a routine (a reload, a link): it is read from the athlete's own list.
  // One that is not there (deleted, or not this athlete's) shows the list, and the address says so.
  useEffect(() => {
    const toList = () => {
      setBuilding(null);
      setEditing(null);
      window.history.replaceState(null, '', address(null));
    };
    if (!building || building === 'new' || editing?.id === building) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/workout-routines', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const found = (((await res.json()).routines ?? []) as WorkoutRoutine[]).find(r => r.id === building) ?? null;
        if (cancelled) return;
        if (found) setEditing(found);
        else toList();
      } catch {
        if (!cancelled) toList();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [building, editing]);

  const setFavourite = async (routine: WorkoutRoutine, on: boolean) => {
    setSaving(routine.id);
    setFailed('');
    // The switch moves at once; the list is read again when the write lands (a favourite changes its place).
    setItems(prev => prev.map(r => (r.id === routine.id ? { ...r, isFavourite: on } : r)));
    try {
      const res = await fetch(`/api/workout-routines/${routine.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ isFavourite: on }),
      });
      if (!res.ok) throw new Error(String(res.status));
      invalidate('/api/workout-routines');
      setReloadKey(k => k + 1);
    } catch {
      setItems(prev => prev.map(r => (r.id === routine.id ? { ...r, isFavourite: !on } : r)));
      setFailed('The favourite could not be saved. Try again.');
    } finally {
      setSaving(null);
    }
  };

  if (building === 'new' || (building && editing?.id === building)) {
    return (
      <RoutineBuilder
        key={building}
        routine={building === 'new' ? null : editing}
        seed={building === 'new' ? seed ?? undefined : undefined}
        profileId={profileId}
        onClose={closeBuilder}
        onSaved={() => {
          setReloadKey(k => k + 1);
          setOpen(null);
          closeBuilder();
        }}
      />
    );
  }
  if (building) return <div className="mx-auto w-full max-w-[720px]"><TrainingCardSkeleton rows={4} /></div>;

  const atCap = count >= MAX_ROUTINES;
  const key = 'ea-gym-key inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-sm font-semibold';

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3" data-training-routines={load.status === 'ready' ? total : ''} data-routines-state={load.status}>
      <button type="button" onClick={() => openBuilder(null)} disabled={atCap} className={`${key} w-full gap-1.5 disabled:opacity-40`} data-routine-new="">
        <Plus className="h-4 w-4" aria-hidden="true" />
        New routine
      </button>
      {atCap && <p className="px-1 text-xs" style={{ color: 'var(--mech-label)' }} data-routine-cap="">You have {MAX_ROUTINES} routines, the most an account holds. Delete one to add another.</p>}

      <label className="ea-gym-well flex h-[48px] items-center gap-2 rounded-[14px] px-4">
        <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-label)' }} aria-hidden="true" />
        <input type="search" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search routines" aria-label="Search routines" className="ea-mech-slot-input w-full text-base" data-routine-search="" />
      </label>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Sort routines">
        {ROUTINE_SORTS.map(s => (
          <button key={s.id} type="button" onClick={() => setSort(s.id)} aria-pressed={sort === s.id} className="ea-gym-key min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold" data-routine-sort={s.id}>
            {s.label}
          </button>
        ))}
      </div>

      {failed && <p className="px-1 text-sm" style={{ color: 'var(--mech-danger-text)' }} role="alert">{failed}</p>}

      {load.status === 'loading' && <TrainingCardSkeleton rows={4} />}
      {load.status === 'error' && <TrainingCardError what="Your routines" onRetry={() => { setLoad({ status: 'loading' }); setReloadKey(k => k + 1); }} />}
      {load.status === 'ready' && items.length === 0 && (
        <TrainingCard data-routines-empty={query ? 'search' : sort === 'favourites' ? 'favourites' : 'none'}>
          <p className="text-sm" style={{ color: 'var(--mech-label)' }}>
            {query ? `No routine named “${query}”` : sort === 'favourites' ? 'No favourite yet. Open a routine and turn on its switch.' : 'No routine yet. Build one, or save a workout as a routine when you finish it.'}
          </p>
        </TrainingCard>
      )}
      {load.status === 'ready' && items.length > 0 && (
        <ul className="space-y-2" data-routine-list="">
          {items.map(routine => {
            const isOpen = open === routine.id;
            return (
              <li key={routine.id} className="ea-gym-panel rounded-2xl" data-routine-row={routine.id} data-routine-favourite={routine.isFavourite ? 'true' : 'false'}>
                <button type="button" onClick={() => setOpen(isOpen ? null : routine.id)} aria-expanded={isOpen} className="ea-interactive flex min-h-[64px] w-full items-center gap-3 rounded-2xl p-3 text-left" data-routine-open="">
                  <span className="h-10 w-10 shrink-0 rounded-xl" style={{ backgroundColor: `var(--gym-area-${routineColourIndex(routine.id)})` }} aria-hidden="true" data-routine-tile="" />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate text-base font-bold" data-routine-row-name="">{routine.name}</span>
                      {routine.isFavourite && <span className="ea-gym-tag shrink-0" data-tone="gold" data-routine-row-favourite="">Favourite</span>}
                    </span>
                    {/* Two short facts, never cut: on a phone the second has its own line, from 640 px they share one. */}
                    <span className="flex flex-wrap gap-x-1 text-xs" style={{ color: 'var(--mech-label)' }} data-routine-row-facts="">
                      <span className="whitespace-nowrap">{routineCounts(routine.exercises)}</span>
                      <span className="w-full whitespace-nowrap sm:w-auto"><span className="hidden sm:inline">· </span>{lastDoneLabel(routine.lastDoneAt)}</span>
                    </span>
                  </span>
                  <ChevronDown className={`h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />
                </button>
                {isOpen && (
                  <div className="px-3 pb-3" data-routine-preview={routine.id}>
                    <ul>
                      {routineLines(routine.exercises).map((line, i) => (
                        <li key={i} className="ea-gym-line flex min-h-[40px] items-center justify-between gap-3 py-2 text-sm" data-routine-line="">
                          <span className="min-w-0 flex-1 break-words font-semibold">{line.name}</span>
                          <span className="ea-mech-readout shrink-0 text-xs">{line.scheme}</span>
                          <span className="w-20 shrink-0 text-right text-xs" style={line.hasWeight ? undefined : { color: 'var(--mech-label)' }} data-routine-line-weight="">{line.weight}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <span className="text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>Favourite</span>
                      <PinSwitch
                        on={routine.isFavourite}
                        onToggle={() => void setFavourite(routine, !routine.isFavourite)}
                        disabled={saving === routine.id}
                        label={routine.isFavourite ? `Remove ${routine.name} from favourites` : `Make ${routine.name} a favourite`}
                        data-routine-favourite-switch=""
                      />
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <Link href={`/app/workout/routine/${routine.id}`} className="ea-gym-gold flex min-h-[48px] items-center justify-center gap-1.5 rounded-[14px] text-sm font-bold" data-routine-start="">
                        <Play className="h-4 w-4" aria-hidden="true" />
                        Start
                      </Link>
                      <button type="button" onClick={() => openBuilder(routine)} className={`${key} min-h-[48px] gap-1.5`} data-routine-edit="">
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                        Edit
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {next !== null && (
            <li ref={sentinel} className="pt-1">
              <button type="button" onClick={() => void loadMore()} disabled={more === 'loading'} className={`${key} w-full`} data-routine-more="">
                {more === 'loading' ? 'Loading…' : more === 'error' ? 'More routines could not be loaded. Try again' : 'Show more routines'}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
