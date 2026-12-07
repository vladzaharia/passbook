import type { PassJson, Personalization } from '../../../passkit/types.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { redactSecret, SCAN_CODE_KIND } from '../passes/scan-code-at-rest.ts';

/**
 * A guest code is derived from the pass and a counter, so the pass keeps only the counter: its input and its
 * stored pass JSON hold `[[pb-guest-code:N]]`, and a surface that shows the code derives it again.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MARK = /\[\[pb-guest-code:(\d{1,4})\]\]/g;
const WHOLE = /^\[\[pb-guest-code:(\d{1,4})\]\]$/;

type PassRef = { id: string; orgId: string };
export interface GuestMark {
  mark: string;
  code: string;
}

export const guestMark = (n: number) => `[[pb-guest-code:${n}]]`;

/** The counter an input value holds; 0 for a value that is not a mark. */
export const guestCounterOf = (value: unknown): number =>
  typeof value === 'string' ? Number(WHOLE.exec(value)?.[1] ?? 0) : 0;

/** Six Crockford characters, five bits each, from 30 bits of a keyed digest of the pass and the counter. */
export async function guestCodeAt(env: object, pass: PassRef, n: number): Promise<string> {
  const hex = await keyedDigest(env, 'guest-code.v2', `${pass.orgId}\n${pass.id}\n${n}`);
  const bits = Number.parseInt(hex.slice(0, 8), 16) >>> 0;
  let code = '';
  for (let i = 0; i < 6; i++) code += ALPHABET[(bits >>> (27 - 5 * i)) & 31];
  return code;
}

/** The code an input value stands for: a mark is derived, any other value is the code itself. */
export async function guestCodeOfValue(env: object, pass: PassRef, value: string): Promise<string> {
  const n = guestCounterOf(value);
  return n > 0 ? guestCodeAt(env, pass, n) : value;
}

/** The input with each mark in its place replaced by the code, and the pairs to put back when storing. */
export async function openGuestInput(
  env: object,
  pass: PassRef,
  input: Personalization,
): Promise<{ input: Personalization; marks: GuestMark[] }> {
  const marks: GuestMark[] = [];
  const opened: Personalization = { ...input };
  for (const [key, value] of Object.entries(input)) {
    const n = guestCounterOf(value);
    if (n === 0) continue;
    const code = await guestCodeAt(env, pass, n);
    marks.push({ mark: guestMark(n), code });
    opened[key] = code;
  }
  return { input: opened, marks };
}

/** The pass JSON with each code replaced by its mark, for storing. */
export function toMarkedJson<T extends PassJson>(json: T, marks: GuestMark[]): T {
  return marks.reduce(
    (acc, m) => redactSecret({ ...SCAN_CODE_KIND, sentinel: m.mark }, acc, m.code) as unknown as T,
    json,
  );
}

/** A stored pass JSON with each mark replaced by the code it stands for. */
export async function openMarkedJson<T extends PassJson>(
  env: object,
  pass: PassRef,
  json: T,
): Promise<T> {
  const text = JSON.stringify(json);
  const counters = new Set([...text.matchAll(MARK)].map((m) => Number(m[1])));
  if (counters.size === 0) return json;
  const codes = new Map<number, string>();
  for (const n of counters) codes.set(n, await guestCodeAt(env, pass, n));
  return JSON.parse(text.replace(MARK, (_m, n: string) => codes.get(Number(n)) ?? '')) as T;
}

/** A stored pass JSON with each mark's place left empty. */
export const blankMarkedJson = <T extends PassJson>(json: T): T =>
  JSON.parse(JSON.stringify(json).replace(MARK, '')) as T;
