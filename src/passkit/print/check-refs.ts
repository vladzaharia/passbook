/** Ids, references, bindings and the snapshot label (01 2.6, 2.7). */
import { AT_PRINT, at, type PlacedFace, type PrintIssue } from './check-types.ts';
import { isSnapshot, ROLE_USES, type RoleUse, roleKind } from './roles.ts';
import type { PrintDesign } from './schema.ts';
import { type Binding, Id, RESERVED } from './schema-base.ts';

export interface CheckContext {
  motifs: ReadonlySet<string>;
}

/** A key that could reach a prototype, anywhere in the spec (a spec built in code skips the schema). */
export function checkKeys(value: unknown, path: string, issues: PrintIssue[]): void {
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) checkKeys(v, `${path}/${i}`, issues);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const key of Object.getOwnPropertyNames(value)) {
    if (RESERVED.has(key))
      issues.push({ code: 'PRINT_KEY', at: path, detail: `reserved key ${key}` });
    else checkKeys((value as Record<string, unknown>)[key], `${path}/${key}`, issues);
  }
}

export function checkOptionIds(design: PrintDesign, issues: PrintIssue[]): void {
  for (const o of design.options ?? [])
    for (const id of [o.id, ...o.values])
      if (!Id.safeParse(id).success)
        issues.push({ code: 'PRINT_ID', at: design.id, detail: `option id ${id}` });
}

function checkBinding(
  b: Binding | undefined,
  use: RoleUse,
  where: string,
  issues: PrintIssue[],
): void {
  if (!b || !('role' in b)) return;
  const kind = roleKind(b.role);
  if (!kind) issues.push({ code: 'PRINT_BIND', at: where, detail: `unknown role ${b.role}` });
  else if (!(ROLE_USES[use] as readonly string[]).includes(kind))
    issues.push({
      code: 'PRINT_BIND',
      at: where,
      detail: `${b.role} is a ${kind} role, not for ${use}`,
    });
}

/** Bound roles that sit after the `back` slot (rank 0) on a card back, in the order they drop. */
const ROLE_RANK: Readonly<Record<string, number>> = { contact: 1, terms: 2 };

export function checkRefs(face: PlacedFace, ctx: CheckContext, issues: PrintIssue[]): void {
  const slots = face.placed.map((p) => p.slot);
  const byId = new Map<string, (typeof slots)[number]>();
  const options = new Map((face.design.options ?? []).map((o) => [o.id, new Set(o.values)]));
  for (const s of slots) {
    if (byId.has(s.id))
      issues.push({ code: 'PRINT_SLOT_DUP', at: at(face, s.id), detail: 'duplicate slot id' });
    if (!Id.safeParse(s.id).success)
      issues.push({ code: 'PRINT_ID', at: at(face, s.id), detail: 'bad slot id' });
    byId.set(s.id, s);
  }
  for (const s of slots) {
    const where = at(face, s.id);
    const ref = (detail: string) => issues.push({ code: 'PRINT_REF', at: where, detail });
    const motif = (id: string) => {
      if (id !== 'glyph:blueprint' && !ctx.motifs.has(id))
        issues.push({ code: 'PRINT_MOTIF', at: where, detail: `unknown motif ${id}` });
    };
    const option = (id: string, values: readonly string[] = []) => {
      const known = options.get(id);
      if (!known) issues.push({ code: 'PRINT_OPTION', at: where, detail: `unknown option ${id}` });
      else
        for (const v of values)
          if (!known.has(v))
            issues.push({ code: 'PRINT_OPTION', at: where, detail: `${id} has no value ${v}` });
    };
    if (s.when) option(s.when.option, s.when.in);
    switch (s.type) {
      case 'text':
        if (s.for !== undefined && !byId.has(s.for)) ref(`labels unknown slot ${s.for}`);
        checkBinding(s.bind, 'text', where, issues);
        break;
      case 'art':
        if (s.fallback !== undefined && byId.get(s.fallback)?.type !== 'motif')
          ref(`fallback ${s.fallback} is not a motif slot`);
        break;
      case 'photo':
        if (typeof s.shape === 'object') option(s.shape.option);
        break;
      case 'stack': {
        // A card back drops terms first, then contact, then the org blocks (02 1.6).
        const ranked = s.items.flatMap((item) => {
          const m = byId.get(item.slot);
          const role = m?.type === 'text' && m.bind && 'role' in m.bind ? m.bind.role : undefined;
          const rank = m?.type === 'back' ? 0 : (ROLE_RANK[role ?? ''] ?? -1);
          return rank < 0 || item.drop === undefined ? [] : [{ rank, drop: item.drop }];
        });
        const orderOk = ranked.every((a) =>
          ranked.every((b) => a.rank >= b.rank || a.drop < b.drop),
        );
        if (!orderOk)
          issues.push({
            code: 'PRINT_STACK',
            at: where,
            detail: 'drop order must be org blocks, then contact, then terms',
          });
        for (const item of s.items) {
          const member = byId.get(item.slot);
          if (!member) ref(`stacks unknown slot ${item.slot}`);
          // A stack offset leaves the dot grid, and a drop could remove the door code.
          else if (member.type === 'code' || member.type === 'typed')
            issues.push({
              code: 'PRINT_STACK',
              at: where,
              detail: `stacks the ${member.type} slot`,
            });
        }
        break;
      }
      case 'facts':
      case 'lines':
        checkBinding(s.bind, 'list', where, issues);
        break;
      case 'list':
        checkBinding({ role: s.over }, 'list', where, issues);
        break;
      case 'chips':
        checkBinding(s.bind, 'list', where, issues);
        if (s.state) checkBinding({ role: s.state.from }, 'state', where, issues);
        break;
      case 'grid':
        if (s.icon) motif(s.icon.motif);
        if (s.state) checkBinding({ role: s.state.from }, 'state', where, issues);
        break;
      case 'motif':
        motif(s.motif);
        checkBinding(s.highlight, 'highlight', where, issues);
        break;
      case 'gauge':
        if (!s.scale)
          issues.push({
            code: 'PRINT_GAUGE',
            at: where,
            detail: 'a gauge needs a scale: clock or month',
          });
        for (const role of [s.from, s.to]) {
          checkBinding({ role }, 'time', where, issues);
          if (role === 'issued')
            issues.push({
              code: 'PRINT_GAUGE',
              at: where,
              detail: 'a gauge never reads the issue time',
            });
        }
        break;
      case 'barcode':
        checkBinding(s.bind, 'code', where, issues);
        break;
    }
  }
  checkSnapshots(face, issues);
}

/** A filled or slashed state from a print-time count says "at print" (01 2.6). */
function checkSnapshots(face: PlacedFace, issues: PrintIssue[]): void {
  const labelled = new Set(
    face.placed.flatMap((p) =>
      p.slot.type === 'text' && p.slot.label === AT_PRINT && p.slot.for ? [p.slot.for] : [],
    ),
  );
  for (const { slot } of face.placed) {
    if (
      slot.type === 'text' &&
      slot.bind &&
      'role' in slot.bind &&
      isSnapshot(slot.bind.role) &&
      !labelled.has(slot.id)
    )
      issues.push({
        code: 'PRINT_SNAPSHOT',
        at: at(face, slot.id),
        detail: `${slot.bind.role} is taken at print and needs the "at print" label`,
      });
    if (slot.type !== 'grid' && slot.type !== 'chips') continue;
    const state = slot.state;
    if (!state || !isSnapshot(state.from)) continue;
    if (!state.styles.filled && !state.styles.slashed) continue;
    if (slot.label === AT_PRINT || labelled.has(slot.id)) continue;
    issues.push({
      code: 'PRINT_SNAPSHOT',
      at: at(face, slot.id),
      detail: `${state.from} is taken at print and needs the "at print" label`,
    });
  }
}
