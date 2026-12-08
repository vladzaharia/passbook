import type { Check, EntityKind, Ref, TargetId } from '../../../shared/tours/lesson-types.ts';

/** A form control as the page shows it. */
export interface FieldState {
  value: string;
  checked: boolean;
  /** A radio group's picked value (a tile's id), apart from the label `value` reads. */
  raw?: string;
}

/** One open dialog, sheet or menu, with the lesson target inside it and the wizard step shown. */
export interface OpenState {
  kind: 'dialog' | 'sheet' | 'menu';
  targets: readonly TargetId[];
  wizardStep: number | null;
}

/** A row from an entity adapter: plain data. */
export type Row = Readonly<Record<string, unknown>>;

/** Everything a check may read, as plain data, so an evaluation needs no page and no cache. */
export interface Snapshot {
  route: { id: string; params: Readonly<Record<string, string>> };
  /** `data-tour` ids clicked during the current step. */
  clicked: ReadonlySet<TargetId>;
  fields: Readonly<Record<TargetId, FieldState>>;
  open: readonly OpenState[];
  entities: Readonly<Record<EntityKind, readonly Row[]>>;
  refs: {
    kit: Readonly<Record<string, string>>;
    context: Readonly<Record<string, string>>;
    made: Readonly<Record<string, string>>;
    /** The signed-in person; absent while the session is unknown. */
    me?: Readonly<Record<string, string>>;
  };
  /** The person pressed Next on a point step. */
  next: boolean;
  /** When the lesson began (ms), for `since` checks; absent means no cut-off. */
  startedAt?: number;
}

/** A row an entity check named with `mark`: the lesson keeps it as "made". */
export interface Mark {
  name: string;
  kind: EntityKind;
  id: string;
}

export interface Verdict {
  ok: boolean;
  marks: readonly Mark[];
}

const NO: Verdict = { ok: false, marks: [] };
const YES: Verdict = { ok: true, marks: [] };

/** A ref's value, or undefined while nothing has set it (a check that needs it cannot pass). */
export function resolveRef(ref: Ref, snap: Snapshot): string | undefined {
  if ('kit' in ref) return snap.refs.kit[ref.kit];
  if ('context' in ref) return snap.refs.context[ref.context];
  if ('param' in ref) return snap.route.params[ref.param];
  if ('me' in ref) return snap.refs.me?.[ref.me];
  return snap.refs.made[ref.made];
}

type Wanted = string | number | boolean | null | Ref;
const isRef = (v: Wanted): v is Ref => typeof v === 'object' && v !== null;
const resolve = (v: Wanted, snap: Snapshot) => (isRef(v) ? resolveRef(v, snap) : v);

function checkRoute(c: Extract<Check, { route: string }>, snap: Snapshot): boolean {
  if (snap.route.id !== c.route) return false;
  return Object.entries(c.params ?? {}).every(([k, v]) => {
    const want = resolve(v, snap);
    return want !== undefined && snap.route.params[k] === want;
  });
}

function checkField(c: Extract<Check, { field: TargetId }>, snap: Snapshot): boolean {
  const f = snap.fields[c.field];
  if (!f) return false;
  if (c.equals !== undefined && f.value !== c.equals) return false;
  if (c.picks !== undefined) {
    const want = resolveRef(c.picks, snap);
    if (want === undefined || f.raw !== want) return false;
  }
  if (c.matches !== undefined && !new RegExp(c.matches).test(f.value)) return false;
  if (c.filled && f.value.trim() === '') return false;
  if (c.checked !== undefined && f.checked !== c.checked) return false;
  return true;
}

function checkOpen(c: Extract<Check, { open: string }>, snap: Snapshot): boolean {
  return snap.open.some(
    (o) =>
      o.kind === c.open &&
      (c.target === undefined || o.targets.includes(c.target)) &&
      (c.wizardStep === undefined || o.wizardStep === c.wizardStep),
  );
}

function checkEntity(c: Extract<Check, { entity: EntityKind }>, snap: Snapshot): Verdict {
  const wanted = Object.entries(c.where).map(([k, v]) => [k, resolve(v, snap)] as const);
  if (wanted.some(([, v]) => v === undefined)) return NO;
  const field = c.since;
  const hits = (snap.entities[c.entity] ?? []).filter(
    (row) =>
      wanted.every(([k, v]) => row[k] === v) &&
      // With no start stamp the field must still be set (an undo happened); it never opens up.
      (field === undefined ||
        (row[field] != null &&
          (snap.startedAt === undefined || Number(row[field]) >= snap.startedAt))),
  );
  if (hits.length < (c.min ?? 1)) return NO;
  const id = hits[0]?.id;
  if (c.mark === undefined || typeof id !== 'string') return YES;
  return { ok: true, marks: [{ name: c.mark, kind: c.entity, id }] };
}

/** Whether the step's check holds on `snap`, and the rows it marks. Pure. */
export function evaluate(check: Check, snap: Snapshot): Verdict {
  if ('route' in check) return checkRoute(check, snap) ? YES : NO;
  if ('clicked' in check) return snap.clicked.has(check.clicked) ? YES : NO;
  if ('field' in check) return checkField(check, snap) ? YES : NO;
  if ('open' in check) return checkOpen(check, snap) ? YES : NO;
  if ('entity' in check) return checkEntity(check, snap);
  if ('all' in check) {
    const parts = check.all.map((c) => evaluate(c, snap));
    return parts.every((p) => p.ok) ? { ok: true, marks: parts.flatMap((p) => p.marks) } : NO;
  }
  if ('any' in check) {
    return check.any.map((c) => evaluate(c, snap)).find((p) => p.ok) ?? NO;
  }
  return snap.next ? YES : NO;
}

/** The entity kinds a check reads, so the observer refreshes only those. */
export function entityKinds(check: Check | undefined): readonly EntityKind[] {
  if (!check) return [];
  if ('entity' in check) return [check.entity];
  if ('all' in check) return check.all.flatMap(entityKinds);
  if ('any' in check) return check.any.flatMap(entityKinds);
  return [];
}
