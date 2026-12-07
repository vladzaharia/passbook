/** The runner's tag calls (assign and enroll): each answer or failure comes back as an assign event. */
import { doneResult } from '../assign/enroll-result.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { MachineEvent } from './access-events.ts';
import type { AssignCmd } from './assign-state.ts';
import type { ScanDeps } from './ports.ts';

interface TagCtx {
  deps: ScanDeps;
  host: { dispatch(event: MachineEvent): void };
  inflight: Set<string>;
}

/** A tag call: the answer or the failure comes back as an assign event, never as a loop `fail`. */
export function sendTag(cmd: AssignCmd & { key?: string }, { deps, host, inflight }: TagCtx): void {
  const tags = deps.tags;
  const key = cmd.c === 'enroll.decline' ? `decline-${cmd.id}` : cmd.key;
  if (!tags || inflight.has(key)) return;
  inflight.add(key);
  const ac = new AbortController();
  let settled = false;
  const fail = (error: unknown) => {
    const info = deps.toFail(error);
    const api = error as {
      status?: number;
      code?: string;
      requestId?: string;
      fields?: Record<string, string>;
    };
    host.dispatch({
      type: 'assign.failed',
      key,
      code: typeof api.code === 'string' ? api.code : null,
      status: typeof api.status === 'number' ? api.status : 0,
      network: info.error === 'network' || info.error === 'timeout',
      ...(info.retryAfterMs !== undefined ? { retryAfterMs: info.retryAfterMs } : {}),
      ...(info.requestId ? { requestId: info.requestId } : {}),
      ...(info.triesLeft !== undefined ? { triesLeft: info.triesLeft } : {}),
      ...(info.error === 'pin_locked' ? { locked: true } : {}),
    });
  };
  const timer = deps.clock.setTimeout(() => {
    if (settled) return;
    settled = true;
    inflight.delete(key);
    ac.abort();
    fail(new DOMException('timeout', 'AbortError'));
  }, SCAN_TIMING.LOOKUP_TIMEOUT);
  const o = { signal: ac.signal };
  const call: Promise<unknown> =
    cmd.c === 'assign.inspect'
      ? tags
          .inspect({ tag: cmd.tag }, o)
          .then((result) => host.dispatch({ type: 'assign.inspected', key, result }))
      : cmd.c === 'assign.bind'
        ? tags
            .bind({ idempotencyKey: cmd.key, ...cmd.body }, o)
            .then((result) =>
              host.dispatch(
                cmd.body.preview
                  ? { type: 'assign.previewed', key, result }
                  : { type: 'assign.bound', key, result },
              ),
            )
        : cmd.c === 'assign.undo'
          ? tags.undo(cmd.bindingId, o).then(() => host.dispatch({ type: 'assign.undone', key }))
          : cmd.c === 'enroll.complete'
            ? tags.complete(cmd.id, { tag: cmd.tag }, o).then((done) =>
                host.dispatch({
                  type: 'assign.bound',
                  key,
                  result: doneResult(done, cmd.request),
                }),
              )
            : tags.decline(cmd.id, o);
  call.then(
    () => {
      settled = true;
      inflight.delete(key);
      deps.clock.clearTimeout(timer);
    },
    (error: unknown) => {
      if (settled) return;
      settled = true;
      inflight.delete(key);
      deps.clock.clearTimeout(timer);
      // A decline nobody waits for: the server expires the request on its own.
      if (cmd.c !== 'enroll.decline') fail(error);
    },
  );
}
