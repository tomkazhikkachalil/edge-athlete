'use client';

import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import RoutinePreviewScreen from '@/components/workouts/RoutinePreviewScreen';

/**
 * /app/workout/routine/[id] — the routine preview (gym redesign Task B3).
 * Opened from a routine tile on the start screen. Nothing is written until
 * its slide; the tab bar is hidden under /app/workout/.
 */
export default function RoutinePreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, initialAuthCheckComplete } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (initialAuthCheckComplete && !user) router.replace(`/?next=${encodeURIComponent(`/app/workout/routine/${id}`)}`);
  }, [initialAuthCheckComplete, user, router, id]);
  if (!initialAuthCheckComplete || !user) return null;
  return <RoutinePreviewScreen routineId={id} />;
}
