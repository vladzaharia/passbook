/**
 * One pass read by two inputs inside SAME_PASS_MS is one scan (INPUTS 3.2). The key is the resolved pass,
 * never the raw read: a tag UID and a QR for the same pass have different signatures. The first read wins;
 * the second is dropped without a verdict, a sound or a request. The server's act dedupe stays the authority.
 */
import type { ScanInput } from '../input/types.ts';
import { SAME_PASS_MS } from '../timing.ts';
import type { MachineState } from './internal.ts';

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

/** True when `input` reads a pass another input read first, inside the window. */
export function samePassRepeat(s: MachineState, input: ScanInput, passId?: string): boolean {
  const id = passId ?? passOfSig(s, input.sig);
  if (id === undefined) return false;
  const l = s.loop;
  const open =
    l.s === 'checking' || l.s === 'applying' || l.s === 'member' || l.s === 'reviewing'
      ? l.input
      : null;
  if (open && open.sig !== input.sig && passOfSig(s, open.sig) === id && live(open.at, input.at))
    return true;
  return (s.ident?.seen ?? []).some(
    (e) => e.passId === id && e.sig !== input.sig && live(e.at, input.at),
  );
}

/** Notes that `input` resolved to `passId`: its signature is an alias, and it opens the pass's window. */
export function learnPass(s: MachineState, input: ScanInput, passId: string): MachineState {
  const ident = s.ident ?? { alias: [], seen: [] };
  const alias = ident.alias.some(([a, p]) => a === input.sig && p === passId)
    ? ident.alias
    : [
        ...ident.alias.filter(([a]) => a !== input.sig),
        [input.sig, passId] as [string, string],
      ].slice(-ALIAS_CAP);
  const open = ident.seen.some((e) => e.passId === passId && live(e.at, input.at));
  const seen = open
    ? ident.seen
    : [
        ...ident.seen.filter((e) => e.passId !== passId && live(e.at, input.at)),
        { passId, sig: input.sig, at: input.at },
      ].slice(-SEEN_CAP);
  return { ...s, ident: { alias, seen } };
}

/** A read that starts a check opens the window of the pass it is already known as. */
export function noteBegin(s: MachineState, input: ScanInput): MachineState {
  const id = passOfSig(s, input.sig);
  return id === undefined ? s : learnPass(s, input, id);
}
