import type { Json } from '../../../shared/contracts/common.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { MappingEntry } from './repo.ts';

export interface PlannedConflict {
  field: string;
  platformValue: Json;
  externalValue: Json;
  winner: 'platform' | 'external';
  rule: 'master' | 'lock';
}

export interface InboundPlan {
  /** The fields that may be written to the pass. */
  keep: Record<string, Json>;
  /** Fields that came back as our own push. */
  echoed: string[];
  conflicts: PlannedConflict[];
}

const stable = (v: Json): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable(v[k] as Json)}`)
          .join(',')}}`
      : JSON.stringify(v ?? null);

/** What `last_pushed_hash` holds: the digest of the fields of a push, key order aside. */
export const hashFields = (fields: Readonly<Record<string, Json>>): Promise<string> =>
  sha256Hex(stable(fields as Json));

const same = (a: Json | undefined, b: Json | undefined): boolean =>
  stable(a ?? null) === stable(b ?? null);

const pick = (from: Readonly<Record<string, Json>>, keys: readonly string[]) =>
  Object.fromEntries(keys.map((k) => [k, from[k] ?? null]));

/**
 * Decides which inbound fields may reach the pass. Order: our own echo is skipped; a manual lock
 * beats inbound; for a `both` field changed on both sides the mapping's master wins and the loser is
 * reported as a conflict. `in` fields and unchanged values always pass.
 */
export async function planInbound(input: {
  mapping: Readonly<Record<string, MappingEntry>> | null;
  fields: Readonly<Record<string, Json>>;
  personalization: Readonly<Record<string, Json>>;
  lastPushedHash: string | null;
  locked: ReadonlySet<string>;
}): Promise<InboundPlan> {
  const { mapping, fields, personalization, lastPushedHash, locked } = input;
  const outKeys = Object.keys(fields).filter((k) => {
    const d = mapping?.[k]?.direction ?? 'in';
    return d === 'out' || d === 'both';
  });
  const echoed =
    lastPushedHash &&
    outKeys.length > 0 &&
    (await hashFields(pick(fields, outKeys))) === lastPushedHash
      ? outKeys
      : [];
  const platformChanged =
    !!lastPushedHash &&
    outKeys.length > 0 &&
    (await hashFields(pick(personalization, outKeys))) !== lastPushedHash;
  const keep: Record<string, Json> = {};
  const conflicts: PlannedConflict[] = [];
  for (const [field, value] of Object.entries(fields)) {
    if (echoed.includes(field)) continue;
    const platformValue = personalization[field] ?? null;
    if (same(value, platformValue)) {
      keep[field] = value;
      continue;
    }
    if (locked.has(field)) {
      conflicts.push({
        field,
        platformValue,
        externalValue: value,
        winner: 'platform',
        rule: 'lock',
      });
      continue;
    }
    const entry = mapping?.[field];
    if (entry?.direction === 'both' && platformChanged) {
      const winner = entry.master ?? 'external';
      conflicts.push({ field, platformValue, externalValue: value, winner, rule: 'master' });
      if (winner === 'platform') continue;
    }
    keep[field] = value;
  }
  return { keep, echoed, conflicts };
}
