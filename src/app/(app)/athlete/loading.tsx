import RouteLoading from '@/components/RouteLoading';

/** A tap on Profile answers at once (Dec 17 2026). It also covers saved, drafts and the public share card, so the words are not "your profile". */
export default function Loading() {
  return <RouteLoading message="Loading..." />;
}
