'use client';

import { useId, useState, type ReactNode } from 'react';

/**
 * The expandable section (after-the-round spec, Dec 10 2026 — C6): a panel
 * with a 48 px header row — label on the left, a one-line summary in the
 * label style, a chevron that turns when open. The header opens and closes
 * the body; a hairline separates the two. Sport-agnostic. Inside `.ea-mech`.
 *
 * The body stays MOUNTED while closed (hidden), so what it holds keeps its
 * state and its place in the page for a reader's find-in-page; pass
 * `lazy` for a body that should not render (or fetch) until first opened.
 */
interface ExpandableSectionProps {
  label: string;
  /** One line, shown beside the label (open or closed). */
  summary?: ReactNode;
  defaultOpen?: boolean;
  /** Controlled use: the caller owns the state. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  /** Do not render the body until it has been opened once. */
  lazy?: boolean;
  /** A control in the header, right of the summary (its own button). */
  action?: ReactNode;
  /** `data-mech-section` — a stable name for tests and links. */
  name?: string;
  className?: string;
  children: ReactNode;
}

export default function ExpandableSection({
  label, summary, defaultOpen = false, open, onToggle, lazy = false, action, name, className = '', children,
}: ExpandableSectionProps) {
  const [own, setOwn] = useState(defaultOpen);
  const [opened, setOpened] = useState(defaultOpen || open === true);
  const isOpen = open ?? own;
  const bodyId = useId();
  const toggle = () => {
    const next = !isOpen;
    if (next) setOpened(true);
    if (open === undefined) setOwn(next);
    onToggle?.(next);
  };
  return (
    <section className={`ea-mech-panel rounded-[18px] ${className}`} data-mech-section={name ?? label} data-open={isOpen ? 'true' : 'false'}>
      <div className="flex items-center min-h-12">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          aria-controls={bodyId}
          className="ea-mech-btn flex-1 min-w-0 min-h-12 flex items-center gap-3 px-4 text-left rounded-[18px]"
          data-mech-section-toggle=""
        >
          <span className="text-sm font-semibold shrink-0" style={{ color: 'var(--mech-text)' }}>{label}</span>
          {summary != null && <span className="ea-mech-micro flex-1 min-w-0 truncate text-right">{summary}</span>}
          {summary == null && <span className="flex-1" />}
          <svg
            viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
            className="shrink-0 transition-transform duration-200"
            style={{ color: 'var(--mech-chevron)', transform: isOpen ? 'rotate(180deg)' : undefined }}
          >
            <path d="M3.5 6l4.5 4.5L12.5 6" />
          </svg>
        </button>
        {action != null && <div className="shrink-0 pr-2">{action}</div>}
      </div>
      <div id={bodyId} hidden={!isOpen} style={{ borderTop: '1px solid var(--mech-hairline)' }} data-mech-section-body="">
        {(!lazy || opened || isOpen) && children}
      </div>
    </section>
  );
}
