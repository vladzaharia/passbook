import { useEffect, useRef } from 'react';
import type { TemplateSummaryDto } from '@/shared/contracts/templates.ts';
import { usePracticeItems } from '../../ui/lesson/practice-query.ts';

/**
 * The learner's own practice template, so the composer can mark it apart from a colleague's of the same
 * name. A new message gets it ticked once, when it is among the templates on offer.
 */
export function useKitTemplate(
  orgId: string,
  usable: readonly TemplateSummaryDto[],
  skip: boolean,
  pick: (id: string) => void,
): string | undefined {
  const items = usePracticeItems(orgId);
  const id = items.data?.items.find((i) => i.kind === 'template' && i.piece === 'template')?.id;
  const done = useRef(false);
  useEffect(() => {
    if (skip || done.current || !id || !usable.some((t) => t.id === id)) return;
    done.current = true;
    pick(id);
  }, [skip, id, usable, pick]);
  return id;
}
