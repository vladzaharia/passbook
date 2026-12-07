import { useRouterState } from '@tanstack/react-router';
import { useMemo } from 'react';
import type { LessonMeta } from '../../../shared/tours/lesson-types.ts';
import { useAdminScope, useOrgScope } from '../../lib/org-filter.tsx';
import { availableLessons, lessonsOnPage } from './catalog.ts';

/** The lessons this person can run in the scope they are in, and those that teach the page they are on. */
export function usePageLessons(): { all: LessonMeta[]; here: LessonMeta[] } {
  const scope = useAdminScope();
  const { membership } = useOrgScope();
  const routeId = useRouterState({ select: (r) => r.matches.at(-1)?.routeId ?? '' });
  const kind = scope?.kind === 'org' ? 'org' : scope?.kind === 'platform' ? 'platform' : null;
  const caps = membership?.capabilities;
  const all = useMemo(
    () => (kind ? availableLessons({ kind, caps: caps ?? [] }, import.meta.env.DEV) : []),
    [kind, caps],
  );
  const here = useMemo(() => lessonsOnPage(all, routeId), [all, routeId]);
  return { all, here };
}
