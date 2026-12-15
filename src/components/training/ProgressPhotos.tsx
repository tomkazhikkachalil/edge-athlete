'use client';

import { useRef, useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import { stageUpload } from '@/lib/media/upload';
import { MAX_PROGRESS_PHOTOS, photoDayLabel, type ProgressPhoto } from '@/lib/training/photos';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

/**
 * Body → Progress photos (Training tab redesign, Task F, Dec 15 2026). The
 * athlete's alone: this card is drawn only for the athlete on their own page,
 * the route reads only the session's own photos, and each picture comes from
 * its own route, which answers nobody else. A supervised child profile has no
 * card (the route says so and refuses an upload).
 *
 * "+ Photo" picks a picture; it goes straight to storage (the direct upload),
 * then the server keeps it under the athlete's private folder with its day.
 * A photo opens in place; Delete asks first and is a real delete.
 */

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function ProgressPhotos() {
  const [mine, setMine] = useState(0);
  const { load, retry } = useCardLoad<{ photos: ProgressPhoto[]; supervised: boolean }>('/api/training/photos', mine);
  const input = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(today);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (load.status === 'loading') return <TrainingCardSkeleton rows={2} />;
  if (load.status === 'error') return <TrainingCardError what="Progress photos" onRetry={retry} />;
  if (load.data.supervised) return null;
  const photos = load.data.photos;
  const shown = photos.find(p => p.id === open) ?? null;
  const full = photos.length >= MAX_PROGRESS_PHOTOS;

  const add = async (file: File) => {
    setAdding(true);
    setError('');
    try {
      if (!file.type.startsWith('image/')) return setError('A progress photo must be a picture');
      const staged = await stageUpload(file);
      const res = await fetch('/api/training/photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ path: staged.path, takenOn: day }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setError(body.error || 'The photo could not be saved. Try again.');
      setMine(n => n + 1);
    } catch {
      setError('The photo could not be saved. Try again.');
    } finally {
      setAdding(false);
      if (input.current) input.current.value = '';
    }
  };

  const remove = async () => {
    if (!shown) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/training/photos/${shown.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      setOpen(null);
      setMine(n => n + 1);
    } catch {
      setError('The photo could not be deleted. Try again.');
    } finally {
      setDeleting(false);
      setConfirm(false);
    }
  };

  return (
    <TrainingCard
      heading="Progress photos"
      trailing={
        <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--mech-label)' }} data-photos-only-you="">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Only you
        </span>
      }
      data-progress-photos={photos.length}
    >
      {photos.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--mech-label)' }} data-photos-empty="">No photo yet</p>
      ) : (
        <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {photos.map(p => (
            <li key={p.id} className="shrink-0">
              <button type="button" onClick={() => setOpen(open === p.id ? null : p.id)} aria-pressed={open === p.id} aria-label={`Photo from ${photoDayLabel(p.takenOn)}`} className="ea-gym-well block overflow-hidden rounded-xl" style={open === p.id ? { outline: '2px solid var(--mech-gold)' } : undefined} data-progress-photo={p.id}>
                {/* The athlete's private picture, streamed by its own signed-in route: the image optimizer cannot (and must not) fetch it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" className="h-32 w-24 object-cover" loading="lazy" />
                <span className="block px-1 py-1 text-center text-xs" style={{ color: 'var(--mech-label)' }}>{photoDayLabel(p.takenOn)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {shown && (
        <div className="mt-3" data-progress-photo-open={shown.id}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the same private, signed-in stream as the row above */}
          <img src={shown.url} alt={`Progress photo from ${photoDayLabel(shown.takenOn)}`} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-xl" />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">{photoDayLabel(shown.takenOn)}</span>
            <button type="button" onClick={() => setConfirm(true)} className="ea-gym-key inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-sm font-semibold" style={{ color: 'var(--mech-danger-text)' }} data-progress-photo-delete="">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete photo
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center gap-2">
        <label className="ea-gym-well flex h-[44px] min-w-0 flex-1 items-center rounded-[14px] px-3">
          <span className="sr-only">The day the photo is from</span>
          <input type="date" value={day} max={today()} onChange={e => setDay(e.target.value || today())} className="ea-mech-slot-input w-full bg-transparent text-base" data-progress-photo-day="" />
        </label>
        <button type="button" onClick={() => input.current?.click()} disabled={adding || full} className="ea-gym-key inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold disabled:opacity-40" data-progress-photo-add="">
          <Plus className="h-4 w-4" aria-hidden="true" />
          {adding ? 'Saving…' : 'Photo'}
        </button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void add(f); }} data-progress-photo-input="" />
      </div>
      {full && <p className="mt-2 text-xs" style={{ color: 'var(--mech-label)' }}>You have {MAX_PROGRESS_PHOTOS} photos, the most an account keeps. Delete one to add another.</p>}
      {error && <p className="mt-2 text-sm" style={{ color: 'var(--mech-danger-text)' }} role="alert" data-progress-photo-error="">{error}</p>}

      <ConfirmModal
        isOpen={confirm}
        title="Delete this photo?"
        message={shown ? `The photo from ${photoDayLabel(shown.takenOn)} will be permanently deleted. It cannot be brought back.` : ''}
        confirmText={deleting ? 'Deleting…' : 'Delete'}
        cancelText="Keep it"
        confirmButtonClass="bg-red-600 hover:bg-red-700 text-white"
        onConfirm={remove}
        onCancel={() => setConfirm(false)}
        overlayZClass="z-[60]"
      />
    </TrainingCard>
  );
}
