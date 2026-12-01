'use client';

import { useState, type ReactNode } from 'react';
import ConfirmModal from '@/components/ConfirmModal';
import LogoDevAttribution from '@/components/LogoDevAttribution';
import { useToast } from '@/components/Toast';
import CaptionPanel from '@/components/composer/CaptionPanel';
import MediaSection, { type ComposerMediaItem, type ComposerUpload } from '@/components/composer/MediaSection';
import SlideToConfirm from '@/components/mech/SlideToConfirm';
import { useUnitSystem } from '@/hooks/useUnitSystem';
import { finalPreviewModel } from '@/lib/golf/final-preview';
import { savedRoundCover, savedRoundPreviewInput } from '@/lib/golf/final-preview-saved';
import { logoUrl, websiteDomain } from '@/lib/logo-dev';
import { attachRoundMedia } from '@/lib/media/attach-round-media';
import { reportMediaFailure } from '@/lib/media/report-failure';
import { MAX_UPLOAD_BYTES } from '@/lib/media/upload-rules';
import { validateFiles } from '@/lib/media/validation';
import { slideWords } from '@/lib/posts/composer-rules';
import type { CompleteGolfScorecard } from '@/types/group-posts';
import GolfFinalPreview from './GolfFinalPreview';

/**
 * The final preview of a SAVED golf round (Nov 30 2026): a finished live
 * round, or an already-played round kept as a draft, on its draft page. The
 * same `GolfFinalPreview` as the composer's last step, fed from the saved
 * round, with this screen's own story and footer:
 *
 *  - media is the ROUND's: a file added here uploads and attaches at once; a
 *    remove takes it off the round and its post (asked first: it cannot be
 *    brought back). The order is the round's own (round shots, then the holes
 *    in order), so there is no reorder and no editor here;
 *  - the caption is the draft's notes, saved as it is typed (the page's);
 *  - the date is the day the round was played and is not changed here;
 *  - Back keeps the draft; the slide posts it.
 */
const MAX_ROUND_MEDIA = 10;

interface PendingFile {
  id: string;
  url: string;
  type: 'image' | 'video';
  progress: number;
}

interface SavedRoundPreviewProps {
  round: CompleteGolfScorecard;
  /** The owner posts, adds and removes; anyone else only reads. */
  canEdit: boolean;
  caption: string;
  onCaption: (next: string) => void;
  maxCaption: number;
  /** Under the caption: the "Saved" line. */
  captionNote?: ReactNode;
  /** The feed switch. */
  feedSwitch?: ReactNode;
  /** Keep as draft and Delete. */
  secondary?: ReactNode;
  /** The round changed on the server (media added or removed): read it again. */
  onChanged: () => void;
  onBack: () => void;
  onPost: () => void;
  posting: boolean;
  posted: boolean;
  /** Another action of the page is running. */
  disabled?: boolean;
}

export default function SavedRoundPreview({ round, canEdit, caption, onCaption, maxCaption, captionNote, feedSwitch, secondary, onChanged, onBack, onPost, posting, posted, disabled = false }: SavedRoundPreviewProps) {
  const { sys } = useUnitSystem();
  const { showError } = useToast();
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [askRemove, setAskRemove] = useState<string | null>(null);

  const groupPostId = round.group_post.id;
  const logo = logoUrl(websiteDomain(round.golf_data.course?.website ?? undefined) ?? undefined, 36);
  const model = finalPreviewModel(savedRoundPreviewInput(round, { units: sys, logoUrl: logo }));
  const saved = savedRoundCover(round.media);
  const uploading = pending.length > 0;

  const items: ComposerMediaItem[] = [
    ...saved.map(m => ({ id: m.id, url: m.url, type: m.type, posterUrl: m.posterUrl ?? undefined, editable: false, tooLong: false, willProcess: false })),
    ...pending.map(p => ({ id: p.id, url: p.url, type: p.type, editable: false, tooLong: false, willProcess: false })),
  ];
  const uploadOf = (id: string): ComposerUpload => {
    const p = pending.find(x => x.id === id);
    return p ? { status: 'pending', progress: p.progress } : { status: 'stored', progress: 1 };
  };

  // One at a time, in the order picked: each is on the round before the next starts.
  const addFiles = async (list: FileList | File[]) => {
    const { accepted, rejected } = validateFiles(Array.from(list), { maxBytes: MAX_UPLOAD_BYTES, allowVideo: true, maxCount: MAX_ROUND_MEDIA, existingCount: items.length });
    if (rejected.length > 0) showError('File not added', rejected[0].message);
    const queued = accepted.map(file => ({ file, entry: { id: `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`, url: URL.createObjectURL(file), type: file.type.startsWith('video/') ? 'video' as const : 'image' as const, progress: 0 } }));
    if (queued.length === 0) return;
    setPending(prev => [...prev, ...queued.map(q => q.entry)]);
    for (const { file, entry } of queued) {
      try {
        await attachRoundMedia(groupPostId, file, {
          onProgress: fraction => setPending(prev => prev.map(p => (p.id === entry.id ? { ...p, progress: fraction } : p))),
        });
        onChanged();
      } catch (e) {
        showError(`${entry.type === 'video' ? 'Video' : 'Photo'} not added`, e instanceof Error ? e.message : 'Try it again.');
        reportMediaFailure({ step: 'round-attach', message: e instanceof Error ? e.message : String(e), file: { type: file.type, size: file.size } });
      } finally {
        URL.revokeObjectURL(entry.url);
        setPending(prev => prev.filter(p => p.id !== entry.id));
      }
    }
  };

  const remove = async (id: string) => {
    setAskRemove(null);
    setRemoving(id);
    try {
      const res = await fetch(`/api/group-posts/${groupPostId}/media/${id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        showError('Could not remove it', typeof body.error === 'string' ? body.error : 'Please try again.');
        return;
      }
      onChanged();
    } finally {
      setRemoving(null);
    }
  };

  const locked = disabled || posting || posted || removing !== null;

  return (
    <div className="ea-mech ea-mech-final-page rounded-3xl" data-draft-preview="">
      <div className="px-3 pt-3 sm:px-5 sm:pt-5">
        <GolfFinalPreview
          model={model}
          cover={saved}
          story={
            <>
              {canEdit && (
                <MediaSection
                  items={items}
                  uploadOf={uploadOf}
                  onFiles={files => { if (!locked) void addFiles(files); }}
                  arrange={false}
                  selectedId={null}
                  onSelect={() => undefined}
                  onRemove={id => { if (!locked && !id.startsWith('pending-')) setAskRemove(id); }}
                  onRetry={() => undefined}
                  onEdit={() => undefined}
                  onCover={() => undefined}
                  onMove={() => undefined}
                  onVideoMeta={() => undefined}
                  infoLines={[
                    `Up to ${MAX_ROUND_MEDIA} photos or videos on a round, ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB each.`,
                    'Round photos come first, then each hole in order. The first one is the cover.',
                  ]}
                />
              )}
              {canEdit && (
                <div data-draft-notes="">
                  <CaptionPanel caption={caption} onCaption={onCaption} maxCaption={maxCaption} />
                  {captionNote}
                </div>
              )}
              {canEdit && feedSwitch}
              {secondary}
            </>
          }
          credit={logo ? <LogoDevAttribution className="text-[11px] text-[color:var(--mech-label)]" /> : null}
        />
      </div>

      {/* Pinned to the foot of the screen (above the phone's tab bar): Back keeps the draft, the slide posts it. */}
      <div className="ea-mech-final-foot flex items-center gap-2 px-3 pt-2.5 sm:px-5" data-draft-footer="">
        <button type="button" onClick={onBack} disabled={locked} className="ea-mech-back h-12 min-h-[44px] w-[92px] shrink-0 max-[359px]:w-[72px]" data-draft-back="">
          Back
        </button>
        <div className="min-w-0 flex-1 min-[900px]:ml-auto min-[900px]:w-80 min-[900px]:flex-none">
          <SlideToConfirm
            tone="post"
            label={slideWords({ uploading, posting: false, posted: false })}
            busyLabel="Posting"
            doneLabel="Posted"
            ariaLabel="Slide to post"
            onConfirm={onPost}
            disabled={!canEdit || uploading || disabled || removing !== null}
            busy={posting}
            done={posted}
          />
        </div>
      </div>

      <ConfirmModal
        isOpen={askRemove !== null}
        title="Remove it from the round?"
        message="It comes off the round and its post. This cannot be undone."
        confirmText="Remove"
        onConfirm={() => { if (askRemove) void remove(askRemove); }}
        onCancel={() => setAskRemove(null)}
      />
    </div>
  );
}
