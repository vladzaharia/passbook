/**
 * The command runner: executes what the reducer asks for over the injected ports, and feeds the
 * results back as events. It owns the in-flight requests, their timeouts and the unsure retries.
 */

import { doneResult } from '../assign/enroll-result.ts';
import { afterSync } from '../offline/sync-gate.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { MachineEvent } from './access-events.ts';
import { type AssignCmd, isAssignCmd } from './assign-state.ts';
import { isBundleCmd } from './bundle-peek.ts';
import { peekBundle } from './commands-bundle.ts';
import { runIdentify } from './commands-identify.ts';
import { createRetry, isPlainAuto } from './commands-resend.ts';
import { directionOf, inputBody, type Wire, wireOf, withoutPin } from './commands-wire.ts';
import { isIdentifyCmd } from './identify-state.ts';
import type { ActBody, ResolveBody, ScanDeps, UnsureRow } from './ports.ts';
import type { Cmd, Draft, ScanEvent, ScanOutcome, ScanState, Unsure } from './types.ts';

export interface Host {
  state(): ScanState;
  dispatch(event: MachineEvent): void;
  beat(beat: Extract<Cmd, { c: 'beat' }>['beat']): void;
}

export function createRunner(deps: ScanDeps, host: Host) {
  /** Requests on the wire, by key. */
  const inflight = new Set<string>();
  /** Check in now: the identify each key's act came from. */
  const origins = new Map<string, { identifyId: string }>();
  const bodies = new Map<string, { wire: Wire; draft: Draft; direction?: 'in' | 'out' }>();

  function actBody(key: string, wire: Wire, draft: Draft | 'auto'): ActBody {
    const state = host.state();
    const d = draft === 'auto' ? null : draft;
    return {
      idempotencyKey: key,
      input: inputBody(wire),
      clientTs: deps.clock.now(),
      ...deps.base(),
      actionId: d ? d.actionId : 'auto',
      ...(d && d.amount !== null ? { amount: d.amount } : {}),
      ...directionOf(d, state, deps),
      ...(d?.overrideOf ? { overrideOf: d.overrideOf } : {}),
      ...(d?.value !== undefined ? { value: d.value as ActBody['value'] } : {}),
      ...(d?.expectedVersion !== undefined ? { expectedVersion: d.expectedVersion } : {}),
      ...(d?.confirmed ? { confirmed: true } : {}),
      ...(d?.group ? { group: 'bundle' as const } : {}),
      ...(d?.approval ? { approval: d.approval } : {}),
      ...(origins.has(key) ? { origin: origins.get(key) } : {}),
    };
  }

  /** A body stays while its request is on the wire, a retry entry holds it, or a pipelined reply not yet shown may still become one. */
  const sweep = () => {
    const state = host.state() as ScanState & { pipe?: { key: string } | null };
    for (const key of bodies.keys())
      if (!inflight.has(key) && state.pipe?.key !== key && !state.unsure.some((u) => u.key === key))
        bodies.delete(key);
    for (const key of origins.keys())
      if (!inflight.has(key) && !state.unsure.some((u) => u.key === key)) origins.delete(key);
  };

  /** Sends one request. Timeout aborts it; the answer or failure becomes an event. */
  function send(
    key: string,
    call: (signal: AbortSignal) => Promise<unknown>,
    onAnswer: (outcome: ScanOutcome) => ScanEvent,
  ): void {
    if (inflight.has(key)) return;
    inflight.add(key);
    const ac = new AbortController();
    let settled = false;
    const timer = deps.clock.setTimeout(() => {
      if (settled) return;
      settled = true;
      inflight.delete(key);
      ac.abort();
      host.dispatch({ type: 'fail', key, error: 'timeout' });
      sweep();
    }, SCAN_TIMING.LOOKUP_TIMEOUT);
    call(ac.signal).then(
      (outcome) => {
        if (settled) return;
        settled = true;
        inflight.delete(key);
        deps.clock.clearTimeout(timer);
        host.dispatch(onAnswer(outcome as ScanOutcome));
        sweep();
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        inflight.delete(key);
        deps.clock.clearTimeout(timer);
        const info = deps.toFail(error);
        host.dispatch({ type: 'fail', key, ...info });
        sweep();
      },
    );
  }

  const answerOf =
    (key: string) =>
    (outcome: ScanOutcome): ScanEvent => ({
      type: 'answer',
      key,
      outcome,
      ...(outcome.replay ? { replay: true } : {}),
    });

  const retry = createRetry({
    deps,
    state: () => host.state(),
    inflight,
    origins,
    bodies,
    send,
    answerOf,
    actBody,
  });

  function keep(entry: Unsure, wire: Wire, direction: 'in' | 'out' | undefined) {
    const scannerId = deps.scannerId();
    // A tag read never goes to disk: tags need a connection, and the ID stays in memory.
    if (scannerId && !wire.tag) {
      // A code under a draft `/batch` cannot reproduce is never written: it stays in memory.
      if (wire.code !== undefined && !isPlainAuto(entry.draft)) return;
      const origin = origins.get(entry.key);
      const row: UnsureRow = { entry, scannerId, input: wire };
      if (direction) row.direction = direction;
      if (origin) row.origin = origin;
      retry.reset();
      deps.unsure.put(row).catch((error: unknown) => {
        // Persistence is best effort: the retry loop keeps working in memory.
        void error;
      });
    }
  }

  /** A tag call: the answer or the failure comes back as an assign event, never as a loop `fail`. */
  function sendTag(cmd: AssignCmd & { key?: string }): void {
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

  function run(cmds: Cmd[]): void {
    for (const cmd of cmds) {
      if (isBundleCmd(cmd)) {
        peekBundle(deps, host, cmd);
        continue;
      }
      if (isIdentifyCmd(cmd)) {
        runIdentify(cmd, { deps, host, inflight, origins, bodies, send, answerOf, actBody });
        continue;
      }
      if (isAssignCmd(cmd)) {
        sendTag(cmd as AssignCmd & { key?: string });
        continue;
      }
      switch (cmd.c) {
        case 'resolve': {
          const body: ResolveBody = {
            idempotencyKey: cmd.key,
            input: inputBody(wireOf(cmd.input)),
            clientTs: deps.clock.now(),
            ...deps.base(),
          };
          send(cmd.key, (signal) => deps.api.resolve(body, { signal }), answerOf(cmd.key));
          break;
        }
        case 'act': {
          const wire = wireOf(cmd.input);
          const body = actBody(cmd.key, wire, cmd.draft);
          deps.pin?.touch();
          // A PIN is never kept: strip it before the request can become an unsure retry.
          bodies.set(cmd.key, {
            wire,
            draft: withoutPin(cmd.draft),
            ...(body.direction ? { direction: body.direction } : {}),
          });
          send(
            cmd.key,
            (signal) => afterSync(() => deps.api.act(body, { signal })),
            answerOf(cmd.key),
          );
          break;
        }
        case 'undo':
          send(
            cmd.key,
            (signal) =>
              deps.api.undo(
                cmd.scanId,
                { idempotencyKey: cmd.key, ...(cmd.approval ? { approval: cmd.approval } : {}) },
                { signal },
              ),
            (outcome) => ({ type: 'undone', key: cmd.key, outcome }),
          );
          break;
        case 'unsure.keep': {
          const body = bodies.get(cmd.entry.key);
          if (body) keep({ ...cmd.entry, draft: body.draft }, body.wire, body.direction);
          break;
        }
        case 'unsure.drop':
          bodies.delete(cmd.key);
          retry.reset();
          deps.unsure.remove(cmd.key).catch((error: unknown) => void error);
          break;
        case 'offline.decide':
          deps.offline?.decide(cmd.key, cmd.input, cmd.unverified === true, cmd.origin);
          break;
        case 'camera':
          deps.camera[cmd.op]();
          break;
        case 'wake':
          if (cmd.op === 'request') deps.wake.request();
          else deps.wake.release();
          break;
        case 'audio':
          deps.audio.unlock();
          break;
        case 'sound':
          if (host.state().prefs.sound) deps.sound.play(cmd.tone);
          break;
        case 'beat':
          host.beat(cmd.beat);
          break;
        case 'announce':
          deps.announce(cmd.text, cmd.polite);
          break;
        case 'focus':
          deps.focus(cmd.target);
          break;
        case 'chip':
          deps.chip(cmd.chip);
          break;
        case 'celebrate':
          deps.celebrate();
          break;
        case 'log':
          // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
          console.info(cmd.code);
          break;
        case 'card.rise':
        case 'card.tuck':
        case 'card.swap':
          // The view animates the layer; its timers are the reducer's deadlines.
          break;
      }
    }
  }

  return { run, retryUnsure: retry.retryUnsure, inflight, bodies, bodyCount: () => bodies.size };
}
