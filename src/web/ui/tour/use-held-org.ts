import { useRef } from 'react';

/**
 * The legacy template links redirect through a page with no scope; a running lesson rides it out.
 * A page that has a scope (a platform page) is a real move, so the org is let go there.
 */
export function useHeldOrg(orgId: string | null, hasScope: boolean, lessonRunning: boolean) {
  const held = useRef<string | null>(null);
  if (orgId || hasScope || !lessonRunning) held.current = orgId;
  return orgId ?? held.current;
}
