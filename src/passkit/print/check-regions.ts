/** Regions (03 3.2, 3.5, 3.6): every region declared on every frame, aliases, caps, kinds, baselines, sizes. */
import {
  allowedKinds,
  blockCap,
  KIND_ROOM,
  type OverflowTarget,
  overflowTargets,
  REGION_CELLS,
  regionStock,
} from './blocks/regions.ts';
import { BLOCK_REGIONS, type BlockKind } from './blocks/schema.ts';
import { checkRegionBoxes } from './check-region-boxes.ts';
import { at, type PlacedFace, type PrintIssue } from './check-types.ts';
import type { DoorCode } from './check-code.ts';
import { type Declared, declarationsOf, fingerprint, resolveRegion } from './region-decl.ts';
import type { SlotOf } from './schema-slots.ts';

/** More fixed text slots than this on a face, and the design is not leaving room for blocks (03 6.4). */
export const MAX_FIXED_TEXT = 4;

type Add = (code: string, slot: string | undefined, detail: string) => void;

function checkCell(face: PlacedFace, d: Declared, add: Add): void {
  const cells = REGION_CELLS[regionStock(face.ref.format, face.ref.face)];
  const perf = face.placed.some((p) => p.slot.type === 'perf');
  for (const r of BLOCK_REGIONS) {
    const decl = d.byRegion.get(r);
    if (!decl) {
      add('PRINT_REGION_UNDECLARED', r, `${r} is not declared: a slot, an alias or none`);
      continue;
    }
    const cell = cells[r];
    const got = fingerprint(decl);
    const ok =
      cell === 'optional' ||
      (cell === 'box' && decl.kind === 'box') ||
      (cell === 'none' && decl.kind === 'none') ||
      (cell === 'details' && got === 'alias:details') ||
      (cell === 'perf' && (decl.kind === 'none' || (decl.kind === 'box' && perf)));
    if (!ok)
      add(
        'PRINT_REGION_CELL',
        r,
        `${r} is ${got} here, 03 3.2 says ${cell === 'perf' ? 'boxes with a perf, else none' : cell}`,
      );
  }
  for (const r of d.repeated) add('PRINT_REGION_DUP', r, `${r} is declared more than once`);
}

function checkAliases(d: Declared, add: Add): void {
  for (const r of BLOCK_REGIONS) {
    const decl = d.byRegion.get(r);
    if (decl?.kind !== 'alias') continue;
    const res = resolveRegion(d.byRegion, r);
    if (!res.ok) add('PRINT_REGION_ALIAS', r, `${r} aliases a region that is ${res.why}`);
    // Strict: one hop. An alias of an alias is refused so a reader never chases a chain.
    else if (res.hops > 1) add('PRINT_REGION_ALIAS', r, `${r} aliases an alias; name the target`);
  }
}

function checkSlot(face: PlacedFace, s: SlotOf<'region'>, add: Add): void {
  const stock = regionStock(face.ref.format, face.ref.face);
  const room = face.stock === 'card' ? 'card' : 'paper';
  const permitted = new Set<BlockKind>(allowedKinds(s.region, stock));
  for (const k of s.allow ?? [])
    if (!permitted.has(k)) add('PRINT_REGION_ALLOW', s.id, `${s.region} may not allow ${k} here`);
  for (const k of s.allow ?? []) {
    const need = KIND_ROOM[k]?.[room];
    if (need && ((s.minW ?? 0) < need[0] || (s.minH ?? 0) < need[1]))
      add('PRINT_REGION_ROOM', s.id, `${k} needs minW ${need[0]} and minH ${need[1]} mm`);
  }
  const cap = blockCap(s.region, stock);
  if ((s.blocks ?? cap) > cap) add('PRINT_REGION_CAP', s.id, `${s.blocks} blocks, cap ${cap}`);
  const order: readonly OverflowTarget[] = overflowTargets(s.region);
  if (s.overflow && !order.includes(s.overflow))
    add('PRINT_REGION_OVERFLOW', s.id, `${s.region} cannot overflow to ${s.overflow}`);
}

function checkBaseline(face: PlacedFace, d: Declared, add: Add): void {
  const stock = regionStock(face.ref.format, face.ref.face);
  const ids = new Set<string>();
  for (const r of BLOCK_REGIONS) {
    const list = face.ref.frame.baseline?.[r];
    if (!list) continue;
    const decl = d.byRegion.get(r);
    const slot = decl?.kind === 'box' ? (decl.placed.slot as SlotOf<'region'>) : undefined;
    if (!slot) {
      add('PRINT_REGION_BASELINE', r, `a baseline for ${r}, which has no boxes of its own`);
      continue;
    }
    const cap = Math.min(slot.blocks ?? blockCap(r, stock), blockCap(r, stock));
    if (list.length > cap) add('PRINT_REGION_CAP', r, `baseline of ${list.length}, cap ${cap}`);
    // Without `allow`, the kinds the stock permits minus those that need room the region does not state.
    const allow = new Set<BlockKind>(slot.allow ?? allowedKinds(r, stock));
    for (const b of list) {
      if (!allow.has(b.kind))
        add('PRINT_REGION_BASELINE', r, `${b.id} is a ${b.kind}, which ${r} does not allow`);
      if (ids.has(b.id)) add('PRINT_REGION_BASELINE', r, `block id ${b.id} is used twice`);
      ids.add(b.id);
    }
  }
}

/** Fixed `text` and `lines` slots draw what an org cannot move; past four a face has no room for blocks (warning). */
function checkFixedText(face: PlacedFace, issues: PrintIssue[]): void {
  const n = face.placed.filter((p) => p.slot.type === 'text' || p.slot.type === 'lines').length;
  if (n > MAX_FIXED_TEXT)
    issues.push({
      code: 'PRINT_FIXED_TEXT',
      at: at(face),
      detail: `${n} fixed text slots, over ${MAX_FIXED_TEXT}`,
      severity: 'warning',
    });
}

/** The region set of one format and face must be the same at every size. */
function checkSizes(
  faces: readonly PlacedFace[],
  decls: Map<PlacedFace, Declared>,
  issues: PrintIssue[],
): void {
  const first = new Map<string, { face: PlacedFace; key: string }>();
  for (const face of faces) {
    const d = decls.get(face);
    if (!d) continue;
    const key = BLOCK_REGIONS.map((r) => `${r}=${fingerprint(d.byRegion.get(r))}`).join(',');
    const group = `${face.ref.format}/${face.ref.face}`;
    const base = first.get(group);
    if (!base) first.set(group, { face, key });
    else if (base.key !== key)
      issues.push({
        code: 'PRINT_REGION_SIZES',
        at: at(face),
        detail: `regions differ from ${base.face.ref.size}: ${key} against ${base.key}`,
      });
  }
}

export function checkRegions(
  faces: readonly PlacedFace[],
  doors: ReadonlyMap<PlacedFace, DoorCode>,
  issues: PrintIssue[],
): void {
  const decls = new Map<PlacedFace, Declared>();
  for (const face of faces) {
    const d = declarationsOf(face.placed, face.ref.frame);
    decls.set(face, d);
    const add: Add = (code, slot, detail) => issues.push({ code, at: at(face, slot), detail });
    checkCell(face, d, add);
    checkAliases(d, add);
    for (const p of face.placed) if (p.slot.type === 'region') checkSlot(face, p.slot, add);
    checkBaseline(face, d, add);
    checkRegionBoxes(face, doors.get(face), issues);
    checkFixedText(face, issues);
  }
  checkSizes(faces, decls, issues);
}
