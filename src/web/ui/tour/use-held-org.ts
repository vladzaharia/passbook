import { useRef } from 'react';

/**
 * The legacy template links redirect through a page with no scope; a running lesson rides it out.
 * A page that has a scope (a platform page), or stays unscoped past the grace, is a real move: the org is let go.
 */
export function useHeldOrg(orgId: string | null, settled: boolean, lessonRunning: boolean) {
  const held = useRef<string | null>(null);
  if (orgId || settled || !lessonRunning) held.current = orgId;
  return orgId ?? held.current;
}
