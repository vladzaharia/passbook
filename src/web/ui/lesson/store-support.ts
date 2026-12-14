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
import { locate, type RouteRef } from './machine.ts';
import { readFields, readOpen } from './probes.ts';
import type { LessonMadeView, LessonPanelStore } from './store.ts';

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
  /** The signed-in person's id, for `{ me }` refs. */
  userId?(): string | undefined;
  /** Progress sink: `useSetLessonProgress`. */
  save(lessonId: string, next: SetLessonProgress): void;
  upNext?(lessonId: string): { id: string; title: string } | null;
  navigate?(to: RouteRef): void;
  /** Show me: the v1 ring on the control. */
  spotlight?(els: HTMLElement[]): void;
  /** A row a check marked; the lesson keeps it as "made". The step passes once this resolves. */
  onMade?(lessonId: string, mark: Mark): void | Promise<void>;
  /** The server refused or lost a mark: the step stays current and the check tries again. */
  onMarkFailed?(lessonId: string, err: unknown): void;
  /** A mark saved after a refusal: the failure notice no longer applies. */
  onMarkSaved?(lessonId: string): void;
  onKeep?(lessonId: string): void;
  onDiscard?(lessonId: string): void;
  onStartNext?(lessonId: string, nextId: string | null): void;
  root?: Document;
  waitMs?: number;
  settleMs?: number;
}

export interface StartOptions {
  /** Stored progress to resume from. */
  resume?: {
    step: number;
    chapter: number;
    version: number;
    context: LessonContext | null;
    /** The server's start of this run, in ms; the browser's kept stamp is only a cache of it. */
    startedAt?: number | null;
  };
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
const kindLabel = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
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
    startedAt?: number;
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
      me: deps.userId?.() ? { userId: deps.userId() as string } : {},
    },
    next: from.next,
    startedAt: from.startedAt,
  };
}

export const madeViewsOf = (made: readonly Made[]): LessonMadeView[] =>
  made.map((m) => ({ id: m.id, kind: kindLabel(m.kind), label: m.label }));

/** The chapters as the reducer plans them: how many steps, and whether a flag still holds each back. */
export const planOf = (def: LessonDefinition, isBlocked: StoreDeps['isBlocked']) =>
  def.chapters.map((c) => ({
    steps: c.steps.length,
    blocked: isBlocked(def.blockedUntil) || isBlocked(c.blockedUntil),
  }));

/** Marks a check made, one per name; `added` are the ones not seen before. */
export function rememberMarks(made: readonly Made[], marks: readonly Mark[], snap: Snapshot) {
  let next = [...made];
  const added: Mark[] = [];
  for (const mark of marks) {
    if (next.some((m) => m.name === mark.name && m.id === mark.id)) continue;
    const row = snap.entities[mark.kind]?.find((r) => r.id === mark.id);
    next = [
      ...next.filter((m) => m.name !== mark.name),
      { ...mark, label: labelOfRow(row, mark.id) },
    ];
    added.push(mark);
  }
  return { made: next, added };
}

/** Where a stored row puts the lesson: its step when the version holds, else the start of its chapter. */
export const resumeAt = (
  plan: ReadonlyArray<{ steps: number; blocked: boolean }>,
  version: number,
  resume: StartOptions['resume'],
) => {
  if (!resume) return undefined;
  return resume.version === version ? locate(plan, resume.step) : { chapter: resume.chapter };
};
