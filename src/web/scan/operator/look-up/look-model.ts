import type { IdentifyRecord } from '../../../../shared/contracts/scan-identify.ts';
import type { IdentifyResult, OfflineLook } from '../../machine/identify-state.ts';

/** One Look up this device made, for the feed: the server keeps none, so the device does. */
export interface LookEntry {
  id: string;
  at: number;
  title: string;
  passId: string | null;
}

export const LOG_MAX = 20;

/** An identified result is a feed row; a miss or a refusal names no one and is not kept. */
export function entryOf(result: IdentifyResult): LookEntry | null {
  const record = result.record;
  if (result.outcome !== 'identified' || !record) return null;
  return {
    id: result.id,
    at: result.at,
    title: record.holder.title,
    passId: record.passes[0]?.passId ?? null,
  };
}

/** Newest first, one row per result, at most `LOG_MAX`. */
export function addLook(log: readonly LookEntry[], entry: LookEntry): LookEntry[] {
  if (log.some((row) => row.id === entry.id)) return [...log];
  return [entry, ...log].sort((a, b) => b.at - a.at).slice(0, LOG_MAX);
}

/** The passes the server says may be checked in. */
export const allowedPasses = (record: IdentifyRecord): string[] =>
  record.passes.filter((pass) => pass.actions[0]?.allowed).map((pass) => pass.passId);

/** The pass Enter checks in: the only one allowed. With several, the operator picks; null. */
export function checkInTarget(record: IdentifyRecord): string | null {
  const allowed = allowedPasses(record);
  return allowed.length === 1 ? (allowed[0] ?? null) : null;
}

export type OfflineKind = 'listed' | 'unlisted' | 'voided' | 'removed' | 'nolist';

export function offlineKind(look: OfflineLook): OfflineKind {
  if (look.listAt === null) return 'nolist';
  if (!look.listed) return 'unlisted';
  if (look.status === 'voided') return 'voided';
  if (look.status === 'removed') return 'removed';
  return 'listed';
}

/** A note's text as sent: trimmed, and null when there is nothing to send or it is too long. */
export function noteBody(text: string, max: number): string | null {
  const body = text.trim();
  return body.length > 0 && body.length <= max ? body : null;
}

/** Scans and looks in one list, newest first; a look sorts after a scan made at the same instant. */
export function mergeLooks<T extends { at: number }>(
  scans: readonly T[],
  looks: readonly LookEntry[],
): ({ item: T } | { entry: LookEntry })[] {
  const rows: ({ item: T } | { entry: LookEntry })[] = [
    ...scans.map((item) => ({ item })),
    ...looks.map((entry) => ({ entry })),
  ];
  const at = (row: { item: T } | { entry: LookEntry }) =>
    'item' in row ? row.item.at : row.entry.at;
  return rows.sort((a, b) => at(b) - at(a));
}
