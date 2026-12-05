import { afterSync } from '../offline/sync-gate.ts';
import type { ScanDeps, UnsureRow } from './ports.ts';
import type { ScanOutcome, Unsure } from './types.ts';

/** A row hydrated after a reload has no code, only the sealed copy: it goes through /batch under its own key. */
export function sealedResend(
  deps: Pick<ScanDeps, 'api'>,
  entry: Unsure,
  row: UnsureRow,
): ((signal: AbortSignal) => Promise<ScanOutcome>) | null {
  const { sealed } = row;
  const resend = deps.api.resend;
  if (!sealed || !resend) return null;
  const item = { key: entry.key, sealed, method: row.input.method, clientTs: entry.at };
  return (signal) => afterSync(() => resend(item, { signal }));
}
