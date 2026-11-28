'use client';

import type { SyntheticEvent } from 'react';
import CaptureInputs from '@/components/media/CaptureInputs';
import MediaTile from '@/components/media/MediaTile';
import VideoFrame from '@/components/media/VideoFrame';
import { CameraIcon, CloseIcon, VideoIcon } from '@/components/golf/scoring/icons';
import type { ComposerMediaItem, ComposerUpload } from './MediaSection';

/**
 * One media row for a whole round (Tom's played-round spec, Nov 28 2026 —
 * A15, D4): a Photo key and a Video key, then the thumbnails, each with a
 * remove key. It is the composer's OWN media list, drawn small: the same
 * capture → validate → attach → upload path as `MediaSection`, which stays
 * on the Create step for editing, reordering and the cover. A photo added
 * here is there too.
 */
interface RoundMediaRowProps {
  items: ComposerMediaItem[];
  uploadOf: (id: string) => ComposerUpload;
  onFiles: (files: FileList | File[], source: 'camera' | 'library') => void;
  onRemove: (id: string) => void;
  onVideoMeta: (id: string, el: HTMLVideoElement) => void;
}

function CaptureKey({ label, colour, onClick, hook, children }: { label: string; colour: string; onClick: () => void; hook: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-round-media-key={hook}
      className="ea-mech-tintkey flex h-[52px] w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[14px]"
      style={{ color: colour }}
    >
      <span aria-hidden="true" className="inline-flex">{children}</span>
      <span className="text-[11px] font-semibold leading-4 text-[color:var(--mech-text)]">{label}</span>
    </button>
  );
}

export default function RoundMediaRow({ items, uploadOf, onFiles, onRemove, onVideoMeta }: RoundMediaRowProps) {
  return (
    <section aria-label="Round media" className="flex min-w-0 items-center gap-2" data-round-media="" data-media-count={items.length}>
      <CaptureInputs onFiles={files => onFiles(files, 'camera')} allowVideo>
        {({ openPhoto, openVideo }) => (
          <>
            <CaptureKey label="Photo" colour="var(--mech-media)" onClick={openPhoto} hook="photo">
              <CameraIcon size={18} />
            </CaptureKey>
            <CaptureKey label="Video" colour="var(--mech-video)" onClick={() => openVideo?.()} hook="video">
              <VideoIcon size={18} />
            </CaptureKey>
          </>
        )}
      </CaptureInputs>

      {items.length === 0 ? (
        <span className="ea-mech-micro min-w-0 truncate pl-1 text-[9px]" data-round-media-empty="">Round media</span>
      ) : (
        <ul className="ea-mech-scroll flex min-w-0 flex-1 gap-2 overflow-x-auto py-1.5 pr-1.5" data-scroll-x="" data-round-media-thumbs="">
          {items.map((item, index) => {
            const upload = uploadOf(item.id);
            const kind = item.type === 'video' ? 'video' : 'photo';
            return (
              <li key={item.id} className="ea-mech-thumb relative h-[52px] w-[52px] shrink-0" data-media-upload={upload.status}>
                <div className="absolute inset-0 overflow-hidden rounded-xl" style={{ backgroundColor: 'var(--mech-recess)', opacity: upload.status === 'pending' ? 0.6 : 1 }}>
                  {item.type === 'image' ? (
                    <MediaTile src={item.url} kind="image" alt="" className="h-full w-full" sizes="52px" />
                  ) : (
                    <VideoFrame src={item.url} poster={item.posterUrl} compact onLoadedMetadata={(e: SyntheticEvent<HTMLVideoElement>) => onVideoMeta(item.id, e.currentTarget)} alt="" className="h-full w-full" sizes="52px" />
                  )}
                </div>
                {/* A 44 px target around the 20 px key, hung on the corner. */}
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  aria-label={`Remove ${kind} ${index + 1}`}
                  className="ea-mech-btn absolute -right-3 -top-3 inline-flex h-11 w-11 items-center justify-center"
                  data-round-media-remove=""
                >
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--mech-key)', color: 'var(--mech-text)', boxShadow: '0 0 0 1.5px var(--mech-hairline)' }}>
                    <CloseIcon size={10} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
