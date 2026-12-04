'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { AvatarImage } from '@/components/OptimizedImage';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { athleteNamesLine, needsCount, needsSummary } from '@/lib/family/needs-count';
import FaIcon from '@/components/FaIcon';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { useFamilyNeeds } from './useFamilyNeeds';

/**
 * Screen 0: the Family console card at the top of the profile menu (avatar
 * dropdown, the drawer, and the guardian's own profile page). Renders
 * NOTHING unless the redesign flag is on and the account is a guardian.
 */
export default function FamilyMenuCard({ onNavigate, className = '' }: { onNavigate?: () => void; className?: string }) {
  const { managedProfiles } = useAuth();
  const { enabled, items, loaded } = useFamilyNeeds();
  if (!enabled) return null;

  const { total } = needsCount(items);
  const setupIds = new Set(
    items.filter(i => i.kind === 'consent_gap' || i.kind === 'credentials_gap').map(i => i.athlete.id)
  );
  const shown = managedProfiles.slice(0, 3);
  const names = athleteNamesLine(managedProfiles.map(p => p.first_name || formatDisplayName(p.first_name, null, p.last_name, p.full_name)));
  const summary = managedProfiles.length === 0 ? 'Set up a profile for your athlete' : loaded ? needsSummary(items) : ' ';

  return (
    <Link
      href="/app/guardian"
      onClick={onNavigate}
      data-family-menu-card=""
      className={`block rounded-xl border border-brand/40 bg-brand-soft/40 hover:bg-brand-soft px-3 py-3 transition-colors ${className}`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-fg">Family console</span>
        {total > 0 && (
          <span className="rounded-md bg-warning px-2 py-0.5 text-[11px] font-bold text-inverse" data-family-menu-count="">
            {total} need{total === 1 ? 's' : ''} you
          </span>
        )}
      </span>
      <span className="mt-2 flex items-center gap-3">
        {shown.length > 0 && (
          <span className="flex shrink-0 -space-x-2">
            {shown.map(p => (
              <span
                key={p.id}
                className={`rounded-full bg-surface p-0.5 border-2 ${setupIds.has(p.id) ? 'border-dashed border-warning' : 'border-success'}`}
              >
                <AvatarImage
                  src={p.avatar_url}
                  alt=""
                  size={32}
                  fallbackInitials={getInitials(formatDisplayName(p.first_name, null, p.last_name, p.full_name))}
                />
              </span>
            ))}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-primary">{names}</span>
          <span className="block truncate text-xs text-muted">{summary}</span>
        </span>
        <FaIcon icon={faChevronRight} className="text-xs text-muted shrink-0" />
      </span>
    </Link>
  );
}
