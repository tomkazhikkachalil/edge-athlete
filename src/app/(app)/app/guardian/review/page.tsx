'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { FEATURE_FLAGS } from '@/lib/features';
import ReviewDeck from '@/components/family/ReviewDeck';

// Family console redesign (docs/specs/family-console.md, screen 3). The
// route only means something with the redesign on; otherwise it hands over
// to today's approvals page, keeping the query (?athlete=).
export default function FamilyReviewPage() {
  const router = useRouter();
  const on = FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
  useEffect(() => {
    if (!on) router.replace(`/app/guardian/approvals${window.location.search}`);
  }, [on, router]);
  if (!on) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
      </div>
    );
  }
  return <ReviewDeck />;
}
