/** The runner's Look up commands: the identify request, the offline status read and "Check in now". */
import { afterSync } from '../offline/sync-gate.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { MachineEvent } from './access-events.ts';
import { wireOf } from './commands-wire.ts';
import type { IdentifyCmd } from './identify-state.ts';
import type { ActBody, ScanDeps } from './ports.ts';
import type { Draft, ScanEvent, ScanOutcome } from './types.ts';

export interface IdentifyCtx {
  deps: ScanDeps;
  host: { dispatch(event: MachineEvent): void };
  inflight: Set<string>;
  /** What an unsure retry resends: the check-in's pass. */
  bodies: Map<string, { wire: ReturnType<typeof wireOf>; draft: Draft }>;
  /** Check in now keeps the identify it came from, so a retry under the same key repeats the body. */
  origins: Map<string, { identifyId: string }>;
  send(
    key: string,
    call: (signal: AbortSignal) => Promise<unknown>,
    onAnswer: (outcome: ScanOutcome) => ScanEvent,
  ): void;
  answerOf(key: string): (outcome: ScanOutcome) => ScanEvent;
  actBody(key: string, wire: ReturnType<typeof wireOf>, draft: 'auto'): ActBody;
}

/** A failed identify call: `toFail` carries the server's code, which tells "not allowed" from the rest. */
function failed(c: IdentifyCtx, key: string, error: unknown): void {
  const info = c.deps.toFail(error);
  c.host.dispatch({
    type: 'identify.failed',
    key,
    error: info.error,
    code: info.code ?? null,
    ...(info.retryAfterMs !== undefined ? { retryAfterMs: info.retryAfterMs } : {}),
  });
}

export function runIdentify(cmd: IdentifyCmd, c: IdentifyCtx): void {
  const { deps } = c;
  switch (cmd.c) {
    case 'identify': {
      const identify = deps.api.identify;
      const key = cmd.key;
      if (!identify) {
        failed(c, key, new TypeError('no identify'));
        return;
      }
      if (c.inflight.has(key)) return;
      c.inflight.add(key);
      const ac = new AbortController();
      let settled = false;
      const done = () => {
        settled = true;
        c.inflight.delete(key);
      };
      const timer = deps.clock.setTimeout(() => {
        if (settled) return;
        done();
        ac.abort();
        c.host.dispatch({ type: 'identify.failed', key, error: 'timeout', code: null });
      }, SCAN_TIMING.LOOKUP_TIMEOUT);
      const w = wireOf(cmd.input);
      const body = {
        idempotencyKey: key,
        input: w.passId
          ? { passId: w.passId, method: 'manual' as const }
          : { code: w.code ?? '', method: w.method },
        clientTs: deps.clock.now(),
        via: cmd.via,
        ...deps.base(),
      };
      identify(body, { signal: ac.signal }).then(
        (result) => {
          if (settled) return;
          done();
          deps.clock.clearTimeout(timer);
          c.host.dispatch({ type: 'identified', key, result });
        },
        (error: unknown) => {
          if (settled) return;
          done();
          deps.clock.clearTimeout(timer);
          failed(c, key, error);
        },
      );
      return;
    }
    case 'identify.look':
      if (deps.offline?.identify) deps.offline.identify(cmd.key, cmd.input);
      else c.host.dispatch({ type: 'identify.failed', key: cmd.key, error: 'network', code: null });
      return;
    case 'identify.checkin': {
      c.origins.set(cmd.key, { identifyId: cmd.identifyId });
      const wire = { passId: cmd.passId, method: 'manual' as const };
      const body = c.actBody(cmd.key, wire, 'auto');
      c.bodies.set(cmd.key, { wire, draft: { actionId: 'auto', amount: null } });
      deps.pin?.touch();
      c.send(
        cmd.key,
        (signal) => afterSync(() => deps.api.act(body, { signal })),
        c.answerOf(cmd.key),
      );
      return;
    }
    case 'identify.persist':
      deps.mode?.persist(cmd.mode);
      return;
  }
}
