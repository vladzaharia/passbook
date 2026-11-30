/** Safe margin, lanyard keep-out and text rules (01 2.7; 02 1.1, 1.3, 1.8). */
import { inset, inside, overlaps } from './box.ts';
import {
  at,
  HERO_ZONE_MAX,
  HERO_ZONE_ROLE,
  type PlacedFace,
  type PrintIssue,
  PUNCH_KEEP_OUT,
  SAFE_MARGIN_MM,
  TEXT_RANGE,
} from './check-types.ts';
import type { Placed } from './frames.ts';
import type { Slot } from './schema-slots.ts';

const marginOk = (s: Slot): boolean =>
  s.type === 'fill' ||
  s.type === 'art' ||
  s.type === 'rule' ||
  (s.type === 'motif' && Boolean(s.repeat || s.bleed));

const keepOutOk = (s: Slot): boolean => s.type === 'fill' || s.type === 'art' || s.type === 'motif';

export function checkZones(face: PlacedFace, issues: PrintIssue[]): void {
  const safe = inset(face.page, SAFE_MARGIN_MM[face.stock]);
  const { format } = face.ref;
  const punch =
    (format === 'card-landscape' || format === 'card-portrait') &&
    (face.ref.frame.punch ?? face.design.punch) === true;
  for (const p of face.placed) {
    if (!marginOk(p.slot) && !inside(p.rect, safe))
      issues.push({
        code: 'PRINT_MARGIN',
        at: at(face, p.slot.id),
        detail: 'crosses the safe margin',
      });
    if (
      punch &&
      !keepOutOk(p.slot) &&
      overlaps(p.rect, PUNCH_KEEP_OUT[format as keyof typeof PUNCH_KEEP_OUT])
    )
      issues.push({
        code: 'PRINT_PUNCH',
        at: at(face, p.slot.id),
        detail: 'enters the lanyard keep-out',
      });
  }
}

/** The smallest step a slot may print text at, from its own size fields. */
function stepsOf(p: Placed): number[] {
  const s = p.slot;
  switch (s.type) {
    case 'text':
      return [s.size[1], s.size[0]];
    case 'list':
      return s.row.flatMap((c) => (c.size === undefined ? [] : [c.size]));
    case 'facts':
    case 'seat':
    case 'chips':
    case 'back':
      return s.size === undefined ? [] : [s.size];
    case 'typed':
    case 'lines':
    case 'credit':
    case 'meta':
      return [s.size];
    default:
      return [];
  }
}

export function checkText(face: PlacedFace, issues: PrintIssue[]): void {
  const range = TEXT_RANGE[face.stock];
  const paper = face.stock !== 'card';
  for (const p of face.placed) {
    const steps = stepsOf(p);
    if (steps.length === 0) continue;
    const where = at(face, p.slot.id);
    const add = (code: string, detail: string) => issues.push({ code, at: where, detail });
    const min = Math.min(...steps);
    const max = Math.max(...steps);
    const hero =
      face.stock === 'half' && p.slot.type === 'text' && p.slot.bind && 'role' in p.slot.bind
        ? p.slot.bind.role === HERO_ZONE_ROLE
        : false;
    if (min < range.min) add('PRINT_TEXT_SIZE', `${min} pt, floor ${range.min} pt`);
    if (max > (hero ? HERO_ZONE_MAX : range.max))
      add('PRINT_TEXT_SIZE', `${max} pt, ceiling ${range.max} pt`);
    if (p.slot.type !== 'text') continue;
    const { colour, font } = p.slot;
    if (min < 7 && colour !== 'ink') add('PRINT_TEXT_INK', `${min} pt text must be ink`);
    if (colour === 'fg' || colour === 'paper') {
      if (paper && min < 8) add('PRINT_TEXT_REVERSED', `reversed text at ${min} pt, floor 8 pt`);
      if (!paper && (min < 7 || font === 'regular' || font === 'mono'))
        add('PRINT_TEXT_REVERSED', 'reversed text on card needs 7 pt and medium or heavier');
    }
  }
}
