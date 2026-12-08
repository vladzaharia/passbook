import type { QueryKey } from '@tanstack/react-query';
import type { PracticeObservedKind } from '../../../shared/contracts/rehearsal.ts';
import { createAdapter, type EntityAdapter } from './adapter.ts';
import { observed } from './practice-api.ts';

/**
 * An adapter whose rows come only from the server's own reading of what the person did since the lesson
 * started. The feature's query keys only say when to look again; their cached rows never count, so an
 * older item, or one made by someone else, cannot tick a step.
 */
export function observedAdapter(cfg: {
  kind: PracticeObservedKind;
  lessonId: string;
  roots: readonly QueryKey[];
}): EntityAdapter {
  return createAdapter({
    kind: cfg.kind,
    roots: cfg.roots,
    accept: () => false,
    fetch: ({ orgId }, signal) => observed(orgId, cfg.lessonId, cfg.kind, signal),
  });
}
