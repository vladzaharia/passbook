/**
 * One pass read by two inputs inside SAME_PASS_MS is one scan (INPUTS 3.2). The key is the resolved pass,
 * never the raw read: a tag UID and a QR for the same pass have different signatures. The first read wins;
 * the second is dropped without a verdict, a sound or a request. The server's act dedupe stays the authority.
 */
import type { ScanInput } from '../input/types.ts';
import { SAME_PASS_MS } from '../timing.ts';
import type { MachineState } from './internal.ts';
import type { ScanOutcome } from './types.ts';

/** What the machine remembers to tell reads of one pass apart from reads of two. */
export interface PassIdent {
  /** A signature that resolved to a pass: newest last. */
  alias: Array<[sig: string, passId: string]>;
  /** The first read of a pass in its window. */
  seen: Array<{ passId: string; sig: string; at: number }>;
}

const ALIAS_CAP = 50;
const SEEN_CAP = 10;

/** The pass a signature stands for, when the device already knows it. */
export function passOfSig(s: MachineState, sig: string): string | undefined {
  if (sig.startsWith('p:')) return sig.slice(2);
  return s.ident?.alias.find(([a]) => a === sig)?.[1];
}

const live = (at: number, now: number) => now - at < SAME_PASS_MS;

/**
 * True when `input` reads a pass another input read first, inside the window. The window stands only
 * once that first read was decided (`learnPass` with `open`): a read that failed never suppresses another.
 */
export function samePassRepeat(s: MachineState, input: ScanInput, passId?: string): boolean {
  const id = passId ?? passOfSig(s, input.sig);
  if (id === undefined) return false;
  return (s.ident?.seen ?? []).some(
    (e) => e.passId === id && e.sig !== input.sig && live(e.at, input.at),
  );
}

/** Notes that `input` resolved to `passId`: its signature is an alias; `open` starts the pass's window. */
export function learnPass(
  s: MachineState,
  input: ScanInput,
  passId: string,
  open: boolean,
): MachineState {
  const ident = s.ident ?? { alias: [], seen: [] };
  const alias = ident.alias.some(([a, p]) => a === input.sig && p === passId)
    ? ident.alias
    : [
        ...ident.alias.filter(([a]) => a !== input.sig),
        [input.sig, passId] as [string, string],
      ].slice(-ALIAS_CAP);
  const stands = ident.seen.some((e) => e.passId === passId && live(e.at, input.at));
  const seen =
    !open || stands
      ? ident.seen
      : [
          ...ident.seen.filter((e) => e.passId !== passId && live(e.at, input.at)),
          { passId, sig: input.sig, at: input.at },
        ].slice(-SEEN_CAP);
  return { ...s, ident: { alias, seen } };
}

const forgetPass = (s: MachineState, passId: string): MachineState =>
  s.ident
    ? { ...s, ident: { ...s.ident, seen: s.ident.seen.filter((e) => e.passId !== passId) } }
    : s;

/** The server decided about the pass: a verdict the second read has nothing to add to. */
const decided = (o: ScanOutcome): boolean =>
  !o.local &&
  o.reason !== 'rate_limited' &&
  (o.kind === 'ok' || o.kind === 'heads_up' || o.kind === 'refused' || o.kind === 'queued');

/** What a verdict teaches: a decided one opens the pass's window; a failed or local one closes it. */
export function notePass(
  s: MachineState,
  input: ScanInput,
  outcome: ScanOutcome,
  passId: string | undefined,
): MachineState {
  if (outcome.local) {
    const known = passOfSig(s, input.sig);
    return known === undefined ? s : forgetPass(s, known);
  }
  if (passId === undefined) return s;
  if (decided(outcome)) return learnPass(s, input, passId, true);
  return forgetPass(learnPass(s, input, passId, false), passId);
}

/** A read parked behind a check: kept unless the check's pass already read it. */
export const unlessRepeat = (s: MachineState, next: ScanInput | null | undefined) =>
  next && !samePassRepeat(s, next) ? next : null;
