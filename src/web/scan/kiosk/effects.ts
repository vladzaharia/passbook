import { type KioskView, KioskWalkInSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { ScanApiError } from '../api/scan-api.ts';
import { BadgePinRequired } from '../api/scan-api-badge.ts';
import type { KioskApi } from './api.ts';
import { runApprove } from './effects-approve.ts';
import { runManagerEffect } from './effects-manager.ts';
import { profileScan } from './effects-profile.ts';
import type { KioskManagerPort } from './manager-port.ts';
import type { KioskEffect, KioskInput, KioskSource, KioskState } from './types.ts';

export interface EffectEnv {
  api: KioskApi;
  manager?: KioskManagerPort;
  takeReferral(): string | undefined;
  holdOperation(id: string): void;
  takeOperation(): string | undefined;
  dispatch(e: KioskInput): void;
  state(): KioskState;
  /** Aborted when the screen is wiped (epoch moves) or the kiosk stops: a guest request in flight is cancelled. */
  signal(): AbortSignal;
  newId(): string;
  /** Resolves after `ms` on the kiosk's clock. */
  wait(ms: number): Promise<void>;
  /** The id a pass scan was sent under, for raising its refusal to staff. */
  scanSent(id: string): void;
  /** Decides a pass scan from the list, with no connection. Answers through `dispatch`. */
  offlineScan(epoch: number, code: string, method: 'camera' | 'hid' | 'nfc'): Promise<void>;
  /** A call that failed and has no screen to tell: classified by `code`, never silent. */
  report(code: string, error: unknown): void;
}

const SIGN_OUT_RETRY_MS = 3000;
/** A replay while the first request still runs: wait and send the same key again, a few times. */
const IN_PROGRESS_RETRIES = 3;
const IN_PROGRESS_BACKOFF_MS = 1000;
const inProgress = (error: unknown): boolean =>
  error instanceof ScanApiError && error.status === 409 && error.code === 'IDEMPOTENCY_IN_PROGRESS';

type Failure = { kind: 'network' | 'rate' | 'server'; retryAfterMs?: number };

export function classify(error: unknown): Failure {
  if (error instanceof ScanApiError) {
    if (error.status === 0) return { kind: 'network' };
    if (error.status === 429)
      return {
        kind: 'rate',
        ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
      };
  }
  return { kind: 'server' };
}

/** Runs one effect; its answer, or its failure, goes back as an event under the effect's epoch. */
export async function runEffect(fx: KioskEffect, env: EffectEnv): Promise<void> {
  const { api, dispatch } = env;
  const signal = env.signal();
  const view = async (epoch: number, source: KioskSource, call: Promise<KioskView>) => {
    try {
      dispatch({ type: 'view', epoch, source, view: await call });
    } catch (error) {
      // Wiped under the request: nothing is waiting for its answer.
      if (signal.aborted) return;
      const f = classify(error);
      if (f.kind === 'network') dispatch({ type: 'net', online: false });
      dispatch({ type: 'fail', epoch, source, ...f });
    }
  };
  switch (fx.t) {
    case 'managerDiscard':
    case 'managerStart':
    case 'managerArm':
    case 'managerCardArm':
    case 'managerTap':
    case 'managerAction':
    case 'managerSave':
    case 'managerOutcome':
    case 'managerCancel':
      return runManagerEffect(fx, env);
    case 'profileCancel':
      return api.profileCustomer(fx.attemptId, { operation: 'cancel' }).then(
        () => undefined,
        () => env.report('kiosk.profile_cancel_failed', new Error('Unable to cancel the review.')),
      );
    case 'scan':
      if (env.state().screen.s === 'profile') return profileScan(fx, env);
      try {
        const id = env.newId();
        const send = (approves?: string) =>
          api.scan({
            code: fx.code,
            method: fx.method,
            scanId: id,
            ...(approves ? { approves } : {}),
          });
        // A badge read is not the refused scan: it must not become the one staff are asked to admit.
        if (!fx.approves) env.scanSent(id);
        const answer: KioskView = await send(fx.approves);
        // A pass read that was no badge is a scan like any other: it is what admit-last takes.
        if (fx.approves && answer.screen !== 'staff_approve' && !answer.staffNote) env.scanSent(id);
        dispatch({
          type: 'view',
          epoch: fx.epoch,
          source: 'pass',
          view: answer,
          scanId: id,
        });
      } catch (error) {
        const f = classify(error);
        if (f.kind !== 'network')
          return dispatch({ type: 'fail', epoch: fx.epoch, source: 'pass', ...f });
        // The connection dropped under the scan: answer it from the list when the policy allows. Never a badge read.
        dispatch({ type: 'net', online: false });
        if (!fx.approves && env.state().rosterQualifies)
          return env.offlineScan(fx.epoch, fx.code, fx.method);
        dispatch({ type: 'fail', epoch: fx.epoch, source: 'pass', ...f });
      }
      return;
    case 'approve':
    case 'approvePin':
      return runApprove(fx, env);
    case 'offlineScan':
      return env.offlineScan(fx.epoch, fx.code, fx.method);
    case 'lookup':
      return view(
        fx.epoch,
        'lookup',
        api.lookup(
          {
            kind: fx.kind,
            value: fx.value,
            ...(fx.direction ? { direction: fx.direction } : {}),
          },
          { signal },
        ),
      );
    case 'code':
      return view(fx.epoch, 'code', api.code({ code: fx.code }, { signal }));
    case 'confirm':
      return view(
        fx.epoch,
        'confirm',
        api.confirm(
          {
            handles: fx.handles,
            ...(fx.requestId ? { approval: { requestId: fx.requestId } } : {}),
          },
          // Once sent, a confirm is not cancelled: the check-in may already stand, and its answer
          // is dropped by epoch if the screen moved on.
        ),
      );
    case 'walkIn': {
      const body = KioskWalkInSchema.safeParse(fx.body);
      if (!body.success)
        return dispatch({ type: 'fail', epoch: fx.epoch, source: 'walkin', kind: 'server' });
      const send = async (): Promise<KioskView> => {
        for (let n = 0; ; n++) {
          try {
            return await api.walkIn(body.data, { signal });
          } catch (error) {
            if (n >= IN_PROGRESS_RETRIES || signal.aborted || !inProgress(error)) throw error;
            await env.wait(IN_PROGRESS_BACKOFF_MS * 2 ** n);
            if (signal.aborted) throw error;
          }
        }
      };
      return view(fx.epoch, 'walkin', send());
    }
    case 'hosts':
      try {
        const { items } = await api.hosts(fx.q, { signal });
        dispatch({ type: 'hostsFound', epoch: fx.epoch, q: fx.q, results: items });
      } catch (error) {
        if (signal.aborted) return;
        const failure = classify(error);
        if (failure.kind === 'rate')
          return dispatch({ type: 'fail', epoch: fx.epoch, source: 'walkin', ...failure });
        dispatch({ type: 'hostsFound', epoch: fx.epoch, q: fx.q, results: null });
      }
      return;
    case 'helpRaise':
      try {
        const key = env.newId();
        const help = await api.raiseHelp(
          fx.topic === 'kiosk_admit' && fx.scanId
            ? { topic: 'kiosk_admit', scanId: fx.scanId, idempotencyKey: key }
            : { topic: 'kiosk_help', idempotencyKey: key },
        );
        dispatch({ type: 'helpRaised', epoch: fx.epoch, view: help });
      } catch (error) {
        env.report('kiosk.help_raise_failed', error);
        dispatch({ type: 'helpFailed', epoch: fx.epoch });
      }
      return;
    case 'helpCancel':
      return api.cancelHelp(fx.id).then(
        () => undefined,
        (error: unknown) => env.report('kiosk.help_cancel_failed', error),
      );
    case 'handoffRevoke':
      return api.revokeHandoff(fx.id).then(
        () => undefined,
        (error: unknown) => env.report('kiosk.handoff_revoke_failed', error),
      );
    case 'staffSignOut':
      // One retry; after that the server's own idle limit ends the session.
      return api
        .staffSignOut()
        .catch(async () => {
          await env.wait(SIGN_OUT_RETRY_MS);
          return api.staffSignOut();
        })
        .then(
          () => undefined,
          (error: unknown) => env.report('kiosk.staff_sign_out_failed', error),
        );
    case 'staffSignIn':
    case 'staffBadge':
      try {
        const session =
          fx.t === 'staffBadge'
            ? await api.staffBadge({
                ...(fx.privateReview ? { requirePersonalPin: true } : {}),
                read: { code: fx.code, method: fx.method === 'hid' ? 'wedge' : fx.method },
              })
            : fx.challenge
              ? await api.staffBadgePin({ challenge: fx.challenge, pin: fx.pin })
              : await api.staffSignIn({ pin: fx.pin });
        if (!session.staff)
          return dispatch({ type: 'staffFail', epoch: fx.epoch, error: 'no_staff' });
        dispatch({
          type: 'staffIn',
          epoch: fx.epoch,
          who: { name: session.staff.name, role: session.staff.role },
          ...(fx.t === 'staffSignIn' && fx.privateReview && fx.challenge && session.expiresAt
            ? { proofUntil: Math.min(session.expiresAt, env.state().now + 60000) }
            : {}),
        });
      } catch (error) {
        if (error instanceof BadgePinRequired)
          return dispatch({
            type: 'staffChallenge',
            epoch: fx.epoch,
            challenge: error.challenge,
            expiresAt: error.expiresAt,
          });
        const code = error instanceof ScanApiError ? error.code : 'server_error';
        // A refusal (4xx) bound nothing. Any other failure may have: the server's binding must not outlive it.
        const refused = error instanceof ScanApiError && error.status >= 400 && error.status < 500;
        if (!refused)
          await api
            .staffSignOut()
            .catch((e: unknown) => env.report('kiosk.staff_sign_out_failed', e));
        dispatch({ type: 'staffFail', epoch: fx.epoch, error: code });
      }
      return;
  }
}
