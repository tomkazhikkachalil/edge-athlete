import Link from 'next/link';
import { Fragment } from 'react';

/**
 * The drill trail (after-the-round spec, Dec 10 2026 — C7): where the reader
 * is in a sport profile, as steps separated by small chevrons. Earlier steps
 * are links back; the current step is a small raised chip. It scrolls
 * sideways when it does not fit. Sport-agnostic: golf walks Career › season
 * › round › hole, another sport Career › season › game. Inside `.ea-mech`.
 */
export interface DrillStep {
  label: string;
  /** A step with no href is the current one (or a plain word between links). */
  href?: string | null;
  /** Extra data-* hooks on the link (the hooks the old "up" links carried). */
  attrs?: Record<string, string>;
}

export default function DrillTrail({ steps, className = '' }: { steps: ReadonlyArray<DrillStep>; className?: string }) {
  if (steps.length === 0) return null;
  const last = steps.length - 1;
  return (
    <nav aria-label="Where you are" className={`ea-mech-scroll overflow-x-auto ${className}`} data-drill-trail="">
      <ol className="flex items-center gap-1 whitespace-nowrap w-max">
        {steps.map((step, i) => (
          <Fragment key={`${i}-${step.label}`}>
            {i > 0 && (
              <li aria-hidden="true" className="flex items-center" style={{ color: 'var(--mech-chevron)' }}>
                <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" focusable="false">
                  <path d="M4.5 2.5L8 6l-3.5 3.5" />
                </svg>
              </li>
            )}
            <li className="flex items-center">
              {i === last || !step.href ? (
                <span
                  aria-current={i === last ? 'page' : undefined}
                  className="inline-flex items-center min-h-8 px-2.5 rounded-lg text-[13px] font-semibold"
                  style={i === last
                    ? { backgroundColor: 'var(--mech-key)', boxShadow: 'var(--mech-key-depth)', color: 'var(--mech-text)' }
                    : { color: 'var(--mech-text-soft)' }}
                  data-drill-step="current"
                >
                  {step.label}
                </span>
              ) : (
                <Link
                  href={step.href}
                  scroll={false}
                  className="ea-mech-btn inline-flex items-center min-h-11 px-1.5 text-[13px] font-semibold rounded-lg"
                  style={{ color: 'var(--mech-accent-light)' }}
                  data-drill-step="link"
                  {...step.attrs}
                >
                  {step.label}
                </Link>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
