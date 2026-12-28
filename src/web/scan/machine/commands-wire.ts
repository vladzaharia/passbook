/** The wire form of a read and the drafts a retry resends: shared by the runner and the bundle peek. */
import type { ScanInput } from '../input/types.ts';
import type { DirectionDraft } from './access-events.ts';
import type { ActBody, ResolveBody, ScanDeps } from './ports.ts';
import type { Draft, ScanOutcome, ScanState } from './types.ts';

export type Wire = Pick<ScanInput, 'code' | 'passId' | 'method' | 'tag' | 'ticketProof'>;

export const wireOf = (i: ScanInput | Wire): Wire => ({
  ...(i.code !== undefined ? { code: i.code } : {}),
  ...(i.tag ? { tag: i.tag } : {}),
  ...(i.ticketProof ? { ticketProof: i.ticketProof } : {}),
  ...(i.passId !== undefined ? { passId: i.passId } : {}),
  method: i.method,
});

export const inputBody = (w: Wire): ResolveBody['input'] =>
  w.tag
    ? {
        tag: w.tag,
        method: 'nfc',
        ...(w.passId ? { passId: w.passId } : {}),
        ...(w.ticketProof ? { ticketProof: w.ticketProof } : {}),
      }
    : w.passId
      ? { passId: w.passId, method: 'manual' }
      : { code: w.code ?? '', method: w.method };

/** The draft a retry resends: the same action, never the Manager's PIN. */
export function withoutPin(draft: Draft | 'auto'): Draft {
  if (draft === 'auto') return { actionId: 'auto', amount: null };
  const { approval: _pin, ...rest } = draft;
  return rest;
}

/** An explicit direction beats the pin, which beats an Out start; Auto sends none. */
function directionOf(
  draft: DirectionDraft | null,
  state: ScanState,
  deps: ScanDeps,
): { direction?: 'in' | 'out' } {
  const direction =
    draft?.direction ?? deps.pin?.get() ?? (state.scope.direction === 'out' ? 'out' : null);
  return direction ? { direction } : {};
}
// Proofs and the original wire stay in memory only while their exact request can be retried.
export interface PendingAction {
  wire: Wire;
  draft: Draft;
  direction?: 'in' | 'out';
  continuation?: string;
  presentation?: string;
  generation?: number | undefined;
}

export function canReview(state: ScanState & { pipe?: unknown }, key: string) {
  const l = state.loop;
  return (
    state.online &&
    !state.block &&
    !state.overlay &&
    !state.pipe &&
    (l.s === 'checking' || l.s === 'applying') &&
    l.key === key &&
    !l.next &&
    !state.unsure.some((row) => row.key === key)
  );
}

/** The initial action and each retry go through the same presentation and generation checks. */
export function createActionWire(
  deps: ScanDeps,
  host: { state(): ScanState },
  bodies: ReadonlyMap<string, PendingAction>,
  origins: ReadonlyMap<string, { identifyId: string }>,
) {
  function actBody(key: string, wire: Wire, draft: Draft | 'auto'): ActBody {
    const state = host.state();
    const d = draft === 'auto' ? null : draft;
    const continuation = bodies.get(key)?.continuation;
    return {
      idempotencyKey: key,
      input: inputBody(wire),
      clientTs: deps.clock.now(),
      ...deps.base(),
      actionId: d ? d.actionId : 'auto',
      ...(d && d.amount !== null ? { amount: d.amount } : {}),
      ...(continuation ? { continuation } : directionOf(d, state, deps)),
      ...(d?.overrideOf ? { overrideOf: d.overrideOf } : {}),
      ...(d?.value !== undefined ? { value: d.value as ActBody['value'] } : {}),
      ...(d?.expectedVersion !== undefined ? { expectedVersion: d.expectedVersion } : {}),
      ...(d?.confirmed ? { confirmed: true } : {}),
      ...(d?.group ? { group: 'bundle' as const } : {}),
      ...(d?.approval ? { approval: d.approval } : {}),
      ...(origins.has(key) ? { origin: origins.get(key) } : {}),
    };
  }

  function submit(body: ActBody, signal: AbortSignal): Promise<ScanOutcome> {
    const { idempotencyKey, continuation } = body;
    const saved = bodies.get(idempotencyKey);
    if (continuation && saved?.generation !== deps.visit?.generation())
      return Promise.reject(new Error('Session changed.'));
    const presentation = saved?.presentation;
    if (presentation) {
      if (!continuation || !deps.visit) return Promise.reject(new Error('Missing confirmation.'));
      return deps.visit.redeem({ presentation, idempotencyKey, continuation }, signal);
    }
    return deps.api.act(body, { signal });
  }

  return { actBody, submit };
}
