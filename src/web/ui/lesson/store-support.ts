import type { QueryClient } from '@tanstack/react-query';
import type { LessonContext, SetLessonProgress } from '../../../shared/contracts/tours.ts';
import type {
  BlockedUntil,
  Check,
  EntityKind,
  LessonDefinition,
  LessonStep,
} from '../../../shared/tours/lesson-types.ts';
import type { EntityAdapter, EntityScope } from './adapter.ts';
import { entityKinds, type Mark, type Row, type Snapshot } from './evaluate.ts';
import type { RouteRef } from './machine.ts';
import { readFields, readOpen } from './probes.ts';
import type { LessonPanelStore } from './store.ts';

export interface StoreDeps {
  qc: QueryClient;
  /** Entity adapters by kind (the generated registry). */
  adapters: Readonly<Record<EntityKind, EntityAdapter>>;
  scope(): EntityScope | null;
  /** The router: where the person is now, and a call when that changes. */
  route: { current(): RouteRef; subscribe(listener: () => void): () => void };
  /** Whether a flag or marker still holds a chapter, or the lesson, back. */
  isBlocked(until: BlockedUntil | undefined): boolean;
  /** The kit pieces made so far, by key, for `{ kit }` refs. */
  kit(): Readonly<Record<string, string>>;
  /** Progress sink: `useSetLessonProgress`. */
  save(lessonId: string, next: SetLessonProgress): void;
  upNext?(lessonId: string): { id: string; title: string } | null;
  navigate?(to: RouteRef): void;
  /** Show me: the v1 ring on the control. */
  spotlight?(els: HTMLElement[]): void;
  /** A row a check marked; the lesson keeps it as "made". */
  onMade?(lessonId: string, mark: Mark): void;
  onKeep?(lessonId: string): void;
  onDiscard?(lessonId: string): void;
  onStartNext?(lessonId: string, nextId: string | null): void;
  root?: Document;
  waitMs?: number;
  settleMs?: number;
}

export interface StartOptions {
  /** Stored progress to resume from. */
  resume?: { step: number; chapter: number; version: number; context: LessonContext | null };
  context?: LessonContext | null;
}

/** The panel's store, plus what the runtime calls. */
export interface LessonEngine extends LessonPanelStore {
  start(def: LessonDefinition, opts?: StartOptions): void;
  /** The person closes the lesson: progress is kept as dismissed. */
  end(): void;
  /** Tears down with no write (unmount). */
  stop(): void;
}

export interface Made extends Mark {
  label: string;
}

const KIND_LABEL: Record<string, string> = {
  template: 'Template',
  pass: 'Pass',
  'api-key': 'API key',
};
export const kindLabel = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
export const labelOfRow = (row: Row | undefined, id: string) =>
  String(row?.name ?? row?.title ?? row?.label ?? id);

export const checkOf = (step: LessonStep): Check =>
  step.check ?? (step.kind === 'point' ? { next: true } : { clicked: step.target });

/** Everything a check may read, gathered from the page, the cache and the lesson's own refs. */
export function buildSnapshot(
  deps: StoreDeps,
  root: Document,
  from: {
    check: Check;
    context: LessonContext | null;
    made: readonly Made[];
    clicked: ReadonlySet<string>;
    next: boolean;
  },
): Snapshot {
  const scope = deps.scope();
  const entities: Record<string, readonly Row[]> = {};
  for (const kind of entityKinds(from.check)) {
    const adapter = deps.adapters[kind];
    entities[kind] = scope && adapter ? adapter.read(deps.qc, scope) : [];
  }
  return {
    route: deps.route.current(),
    clicked: from.clicked,
    fields: readFields(root),
    open: readOpen(root),
    entities,
    refs: {
      kit: deps.kit(),
      context: (from.context ?? {}) as Record<string, string>,
      made: Object.fromEntries(from.made.map((m) => [m.name, m.id])),
    },
    next: from.next,
  };
}
