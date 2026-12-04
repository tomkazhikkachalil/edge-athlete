'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { FEATURE_FLAGS } from '@/lib/features';
import { backOr } from '@/lib/nav-back';
import AppHeader from '@/components/AppHeader';
import FaIcon from '@/components/FaIcon';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import SetupSteps from '@/components/family/SetupSteps';
import ControlsPanel from '@/components/family/ControlsPanel';
import { BTN_PRIMARY } from '@/components/family/ui';
import { ageInYears } from '@/lib/family/controls';

/**
 * Family console, screen 11, step 4 (docs/specs/family-console.md, Phase 2):
 * pick Close, Growing or Ready for a new athlete. A new athlete is already
 * on Close, so Finish without a tap changes nothing. Redesign off → the
 * Family console.
 */
export default function SetupControlsPage() {
  const router = useRouter();
  const params = useParams();
  const profileId = params.profileId as string;
  const { user, profile, managedProfiles, loading, initialAuthCheckComplete } = useAuth();
  const v2 = FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
  const athlete = managedProfiles.find(p => p.id === profileId);

  useEffect(() => {
    if (!initialAuthCheckComplete || loading) return;
    if (!user) router.replace('/');
    else if (!v2) router.replace('/app/guardian');
  }, [initialAuthCheckComplete, loading, user, v2, router]);

  if (!v2 || loading || !initialAuthCheckComplete || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-brand" />
      </div>
    );
  }

  const firstName = athlete?.first_name || 'your athlete';
  return (
    <div className="min-h-screen bg-canvas">
      <AppHeader />
      <main className="mx-auto w-full max-w-xl px-4 py-6" data-family-setup-controls="">
        <button type="button" onClick={() => backOr(router, '/app/guardian')} aria-label="Back" className="ea-icon-btn mb-3 inline-flex items-center justify-center">
          <FaIcon icon={faChevronLeft} />
        </button>
        <SetupSteps step={4} />
        <h1 className="mb-1 text-2xl font-bold text-primary">How involved do you want to be?</h1>
        <p className="mb-4 text-sm text-secondary">
          Pick a starting point for {firstName}. Close is how every new athlete starts.
        </p>
        {athlete ? (
          <ControlsPanel
            athleteId={profileId}
            firstName={firstName}
            age={ageInYears((athlete as { dob?: string | null }).dob ?? null, new Date())}
            guardianFirstName={profile?.first_name || 'You'}
            canEdit
            visibility={null}
            messagingPermission={null}
            onSafetyChanged={() => {}}
            presetCardsOnly
          />
        ) : (
          <p className="text-sm text-secondary">This athlete is not on your account.</p>
        )}
        <button type="button" onClick={() => router.push('/app/guardian')} className={`${BTN_PRIMARY} mt-5 w-full`} data-family-setup-finish="">
          Finish
        </button>
      </main>
    </div>
  );
}
