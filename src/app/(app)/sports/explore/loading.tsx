import RouteLoading from '@/components/RouteLoading';

/** A tap on Sports answers at once (Dec 17 2026). Here, not in /sports: a loading view above that page's redirect() would turn its 307 into a 200. */
export default function Loading() {
  return <RouteLoading message="Loading..." />;
}
