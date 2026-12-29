import { afterSync } from '../offline/sync-gate.ts';
import type { Wire } from './commands-wire.ts';
import type { ActBody, ScanDeps, UnsureRow } from './ports.ts';
import type { Draft, ScanEvent, ScanOutcome, ScanState, Unsure } from './types.ts';

/**
 * A draft `/batch` reproduces exactly: it runs `act` as `auto` with a direction and nothing else. Any
 * other draft (an amount, an override, a group, a value, a confirmation) would hash differently on the
 * server, so a read with a code under one is never written to disk.
 */
export const isPlainAuto = (d: Draft): boolean =>
  d.actionId === 'auto' &&
  d.amount === null &&
  d.value === undefined &&
  d.expectedVersion === undefined &&
  !d.group &&
  !d.overrideOf &&
  !d.confirmed &&
  !d.approval;

/** A row hydrated after a reload has no code, only the sealed copy: it goes through /batch under its own key. */
function sealedResend(
  deps: Pick<ScanDeps, 'api'>,
  entry: Unsure,
  row: UnsureRow,
): ((signal: AbortSignal) => Promise<ScanOutcome>) | null {
  const { sealed } = row;
  const resend = deps.api.resend;
  if (!sealed || !resend) return null;
  const item = {
    key: entry.key,
    sealed,
    method: row.input.method,
    clientTs: entry.at,
    ...(row.direction ? { direction: row.direction } : {}),
  };
  return (signal) => afterSync(() => resend(item, { signal }));
}

interface RetryParts {
  deps: ScanDeps;
  state(): ScanState;
  inflight: Set<string>;
  origins: Map<string, { identifyId: string }>;
  bodies: Map<string, { wire: Wire; draft: Draft; direction?: 'in' | 'out' }>;
  send(
    key: string,
    call: (signal: AbortSignal) => Promise<unknown>,
    onAnswer: (outcome: ScanOutcome) => ScanEvent,
  ): void;
  answerOf(key: string): (outcome: ScanOutcome) => ScanEvent;
  actBody(key: string, wire: Wire, draft: Draft | 'auto'): ActBody;
  submit?(req: ActBody, signal: AbortSignal): Promise<ScanOutcome>;
}

/** The unsure retry loop: resends every entry that still has no answer, with its original key and body. */
export function createRetry(p: RetryParts) {
  let persisted: UnsureRow[] | null = null;
  const { deps } = p;

  async function loadPersisted(): Promise<UnsureRow[]> {
    persisted ??= await deps.unsure.all().catch(() => []);
    return persisted;
  }

  async function retryUnsure(): Promise<void> {
    const state = p.state();
    if (!state.online) return;
    for (const entry of state.unsure) {
      if (entry.state !== 'retrying' || p.inflight.has(entry.key)) continue;
      let body = p.bodies.get(entry.key);
      if (!body) {
        const row = (await loadPersisted()).find((r) => r.entry.key === entry.key);
        const resend = row && sealedResend(deps, entry, row);
        if (resend) p.send(entry.key, resend, p.answerOf(entry.key));
        // A sealed row with no way to send it is left to expire: it has no code to send.
        else if (row && !row.sealed) {
          body = { wire: row.input, draft: entry.draft };
          if (row.origin) p.origins.set(entry.key, row.origin);
          p.bodies.set(entry.key, body);
        }
      }
      if (!body) continue;
      const req = p.actBody(entry.key, body.wire, body.draft);
      p.send(
        entry.key,
        (signal) =>
          afterSync(() => (p.submit ? p.submit(req, signal) : deps.api.act(req, { signal }))),
        p.answerOf(entry.key),
      );
    }
  }

  function reset(): void {
    persisted = null;
  }

  return { retryUnsure, reset };
}
