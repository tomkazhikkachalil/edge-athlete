'use client';

import { needsCount } from '@/lib/family/needs-count';
import { useFamilyNeeds } from './useFamilyNeeds';

/**
 * The small "needs you" number on the avatar, the menu button and the
 * Profile tab. Renders NOTHING unless the redesign flag is on, the account
 * is a guardian and something is waiting. The parent must be `relative`.
 */
export default function NeedsBadge({ className = '-top-1 -right-1' }: { className?: string }) {
  const { enabled, items } = useFamilyNeeds();
  if (!enabled) return null;
  const { total } = needsCount(items);
  if (total === 0) return null;
  return (
    <span
      data-family-needs-badge=""
      aria-label={`${total} in your Family console need you`}
      className={`absolute ${className} min-w-[18px] h-[18px] px-1 rounded-full bg-warning text-inverse text-[11px] font-bold leading-[18px] text-center ring-2 ring-surface pointer-events-none`}
    >
      {total > 9 ? '9+' : total}
    </span>
  );
}
