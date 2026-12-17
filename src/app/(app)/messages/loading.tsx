import RouteLoading from '@/components/RouteLoading';

/** A tap on Messages answers at once (Dec 17 2026) — the same words the page shows while the session resolves. */
export default function Loading() {
  return <RouteLoading message="Loading your messages..." />;
}
