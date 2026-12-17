import RouteLoading from '@/components/RouteLoading';

/** A tap on Calendar answers at once (Dec 17 2026) — the same view the page shows while the session resolves. */
export default function Loading() {
  return <RouteLoading message="Loading your calendar..." />;
}
