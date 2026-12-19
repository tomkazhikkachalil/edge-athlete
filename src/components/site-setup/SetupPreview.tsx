'use client';

import FaIcon from '@/components/FaIcon';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faLock } from '@/lib/icons/fa/lock';
import { monogramOf, type SetupSection, type SetupSectionState } from '@/lib/site-builder/setup';

/**
 * The right side of the five-step setup (Dec 19 2026): a browser frame with
 * the site's address, and under it a sketch of the home page in the chosen
 * colours — the name, the menu of the sections that are on, the cover, and a
 * block per section. It is a sketch of the arrangement, never data: no player,
 * score or date is drawn here. On the Sections step it becomes the page tree.
 */

interface Props {
  host: string;
  slug: string;
  name: string;
  main: string;
  second: string;
  appearance: 'light' | 'dark';
  logoUrl: string | null;
  coverUrl: string | null;
  sections: readonly SetupSection[];
  state: SetupSectionState;
  /** The Sections step shows the page tree in place of the home sketch. */
  tree: boolean;
  pageCount: number;
}

const GROUND = {
  dark: { bg: '#101216', surface: '#181b21', ink: '#f2f3f5', muted: '#a4a9b3', line: '#2a2e35' },
  light: { bg: '#ffffff', surface: '#f4f5f7', ink: '#14161a', muted: '#5c6370', line: '#e4e6ea' },
} as const;

export default function SetupPreview({ host, slug, name, main, second, appearance, logoUrl, coverUrl, sections, state, tree, pageCount }: Props) {
  const g = GROUND[appearance];
  const on = sections.filter(s => state[s.id]);
  const shown = name.trim() || 'Your site';
  const cta = state.registration ? 'Register' : 'Join';

  return (
    <div className="overflow-hidden rounded-lg border border-border-strong bg-surface shadow-lg" data-setup-preview="">
      <div className="flex items-center gap-3 border-b border-border bg-surface-sunken px-3 py-2">
        <FaIcon icon={faLock} className="text-xs text-tertiary" />
        <span className="min-w-0 flex-1 truncate rounded-full bg-surface px-3 py-1.5 text-sm text-tertiary" data-setup-address-bar="">
          {host}/<b className="font-semibold text-primary">{slug || 'your-address'}</b>
        </span>
      </div>

      {tree ? (
        <div className="flex flex-col gap-3 p-6" data-setup-tree="">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400" />
            {pageCount === 1 ? '1 page, made for you' : `${pageCount} pages, made for you`}
          </p>
          <div>
            <span className="inline-flex min-h-[36px] items-center rounded-lg bg-brand px-3 text-sm font-semibold text-white">Home</span>
          </div>
          {on.map(s => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 pl-6" data-setup-tree-row={s.id}>
              <span aria-hidden="true" className="h-px w-3 bg-border-strong" />
              {(s.pages.length > 0 ? s.pages : [s.label]).map((p, i) => (
                <span key={p} className="flex items-center gap-2">
                  {i > 0 && <FaIcon icon={faChevronRight} className="text-[10px] text-tertiary" />}
                  <span
                    className={`inline-flex min-h-[32px] items-center whitespace-nowrap rounded-lg border px-3 text-sm font-medium ${
                      i === 0 ? 'border-brand bg-brand-soft text-primary' : 'border-border text-secondary'
                    }`}
                  >
                    {p}
                  </span>
                </span>
              ))}
              {s.pages.length === 0 && <span className="text-xs text-tertiary">On Home</span>}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ backgroundColor: g.bg, color: g.ink }} data-setup-home="" data-setup-appearance={appearance}>
          <div className="flex items-center gap-3 px-4 py-3 text-xs" style={{ borderBottom: `1px solid ${g.line}` }}>
            {logoUrl ? (
              <span aria-hidden="true" className="h-8 w-8 shrink-0 rounded-lg bg-cover bg-center" style={{ backgroundImage: `url(${logoUrl})` }} />
            ) : (
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-serif text-xs font-bold text-white" style={{ backgroundColor: main }}>
                {monogramOf(shown)}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate font-serif text-base font-bold">{shown}</span>
            <span className="hidden min-w-0 gap-3 truncate sm:flex" style={{ color: g.muted }}>
              {on.slice(0, 5).map(s => (
                <span key={s.id}>{s.label}</span>
              ))}
            </span>
          </div>
          <div
            className="relative flex flex-col gap-3 bg-cover bg-center px-6 py-10 text-white"
            style={{ backgroundColor: second, ...(coverUrl ? { backgroundImage: `linear-gradient(to top, ${second}, rgba(0,0,0,0.25)), url(${coverUrl})` } : {}) }}
            data-setup-cover=""
          >
            <span className="max-w-md font-serif text-[32px] font-bold leading-tight">{shown}</span>
            <span className="self-start rounded-lg px-4 py-2 text-xs font-bold text-white" style={{ backgroundColor: main }}>
              {cta}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 p-4">
            {on.length === 0 && (
              <p className="col-span-2 text-sm" style={{ color: g.muted }}>
                Home
              </p>
            )}
            {on.map(s => (
              <div key={s.id} className="flex flex-col gap-2 rounded-lg p-3" style={{ backgroundColor: g.surface, border: `1px solid ${g.line}` }}>
                <span className="text-[12px] font-bold uppercase tracking-widest" style={{ color: g.muted }}>
                  {s.label}
                </span>
                <span aria-hidden="true" className="h-2 w-3/4 rounded-full" style={{ backgroundColor: g.line }} />
                <span aria-hidden="true" className="h-2 w-1/2 rounded-full" style={{ backgroundColor: g.line }} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
