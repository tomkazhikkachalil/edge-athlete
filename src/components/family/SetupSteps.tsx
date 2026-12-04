'use client';

import { useEffect, useState } from 'react';
import { FEATURE_FLAGS } from '@/lib/features';
import { Eyebrow, Segments } from './ui';

const STEPS = ['Athlete', 'Consent', 'Login', 'Controls'] as const;

/** Whether this visit is part of a setup (client only; false on the server). */
export function inSetupVisit(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('setup') === '1';
}

/** `?setup=1` marks a visit that is part of setting an athlete up (as
 *  opposed to coming back later to view consent or change a login). */
export const SETUP_QUERY = '?setup=1';

/**
 * Family console, screen 11: the step bar across add athlete → consent →
 * login → controls. The three existing pages and everything they send are unchanged; this only
 * shows where the guardian is. Renders nothing with the flag off, and on
 * the consent and login pages nothing outside a setup visit.
 */
export default function SetupSteps({ step }: { step: 1 | 2 | 3 | 4 }) {
  const [inSetup, setInSetup] = useState(step === 1);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (new URLSearchParams(window.location.search).get('setup') === '1') setInSetup(true);
  }, []);
  if (!FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 || !inSetup) return null;
  return (
    <div className="mb-5 flex flex-col gap-2" data-family-setup-step={step}>
      <Eyebrow>
        Step {step} of {STEPS.length} · {STEPS[step - 1]}
      </Eyebrow>
      <Segments done={step} total={STEPS.length} tone="brand" />
    </div>
  );
}
