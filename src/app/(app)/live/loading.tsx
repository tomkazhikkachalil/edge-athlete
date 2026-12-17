import RouteLoading from '@/components/RouteLoading';

/** A tap on Live answers at once (Dec 17 2026). It also covers /live/[groupPostId], so the words name neither. */
export default function Loading() {
  return <RouteLoading message="Loading..." />;
}
