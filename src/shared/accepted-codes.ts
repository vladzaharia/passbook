import {
  ACCEPTED_CODE_KINDS,
  type AcceptedCodeKind,
  AcceptedCodesSchema,
  type AcceptedResult,
  type PresentedCode,
} from './contracts/accepted-codes.ts';
import type { ScanMethod } from './contracts/scan.ts';

export { DYNAMIC_KINDS } from './contracts/accepted-codes.ts';

/** A layer's stored set; null or absent inherits. */
export type AcceptedLayer = readonly AcceptedCodeKind[] | null | undefined;

/** One stored layer: unset inherits (null), an invalid value accepts nothing from that layer. */
export function layerOf(raw: unknown): readonly AcceptedCodeKind[] | null {
  if (raw === null || raw === undefined) return null;
  const parsed = AcceptedCodesSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

export interface AcceptedLayers {
  /** The org default (`scan.acceptedCodes`); unset is all five. */
  org?: AcceptedLayer;
  /** The template manifest's `scan.acceptedCodes`. */
  template?: AcceptedLayer;
  /** The pass's check-in rules; omit when deriving per template. */
  pass?: AcceptedLayer;
  event?: AcceptedLayer;
  /** The session or scanner `settings.checkIn.acceptedCodes`. */
  scanner?: AcceptedLayer;
}

const inOrder = (keep: (k: AcceptedCodeKind) => boolean): AcceptedCodeKind[] =>
  ACCEPTED_CODE_KINDS.filter(keep);

/**
 * The effective set (D4): each side takes its most specific value (pass, else template; scanner, else event),
 * then both sides intersect. One side set: that side. Neither: the org default. Kinds come in contract order.
 * An empty result refuses every kind: `code_not_accepted`, or `tag_not_allowed` for a tag.
 */
export function acceptedCodesFor(layers: AcceptedLayers): AcceptedResult {
  const pass = layerOf(layers.pass);
  const template = layerOf(layers.template);
  const scanner = layerOf(layers.scanner);
  const event = layerOf(layers.event);
  const passSide = pass ?? template;
  const doorSide = scanner ?? event;
  const from: AcceptedResult['from'] = {
    pass: pass ? 'pass' : template ? 'template' : null,
    door: scanner ? 'scanner' : event ? 'event' : null,
  };
  if (passSide && doorSide)
    return { kinds: inOrder((k) => passSide.includes(k) && doorSide.includes(k)), from };
  const side = passSide ?? doorSide;
  if (side) return { kinds: inOrder((k) => side.includes(k)), from };
  const org = layerOf(layers.org);
  return { kinds: org ? inOrder((k) => org.includes(k)) : [...ACCEPTED_CODE_KINDS], from };
}

/** What a door read. `rolling` is a LiveCode the door verified as a credential; anything else rolling-shaped is `static`. */
export type CodeRead =
  | { kind: 'rolling' }
  | { kind: 'tag'; assurance: 'basic' | 'secure' }
  | { kind: 'print'; method: ScanMethod }
  | { kind: 'static' };

/** Classifies a read. A QuadCode typed by hand is `typed`, never `live`. */
export function codeKindOf(read: CodeRead): PresentedCode {
  switch (read.kind) {
    case 'rolling':
      return 'live';
    case 'tag':
      return read.assurance === 'secure' ? 'secure-nfc' : 'basic-nfc';
    case 'print':
      return read.method === 'manual' ? 'typed' : 'print';
    default:
      return 'static';
  }
}

/** A read's kind is in the set. A static scan code is never a member: the LiveCode rule decides it (D2). */
export const codeAccepted = (kinds: readonly AcceptedCodeKind[], code: PresentedCode): boolean =>
  code !== 'static' && kinds.includes(code);

/** The kinds of `ACCEPTED_CODE_KINDS` not in `kinds`: a roster entry's `refuse`, absent when none. */
export function refusedKinds(kinds: readonly AcceptedCodeKind[]): AcceptedCodeKind[] | undefined {
  const refused = inOrder((k) => !kinds.includes(k));
  return refused.length > 0 ? refused : undefined;
}
