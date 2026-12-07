import type { BadgeRead } from '../../../shared/contracts/scan-badges.ts';
import type { ScreenAct } from '../../../shared/contracts/scan-screen-act.ts';
import { ScanApiError } from '../api/errors.ts';
import type { InputClaims } from '../input/claim.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScreenActApi } from './screen-act-api.ts';

export type ActStep = 'listening' | 'checking' | 'pin';

export type ActResult =
  | { kind: 'done'; act: ScreenAct }
  | { kind: 'refused'; code: string }
  | { kind: 'cancelled' };

export interface ActUi {
  /** `expiresAt` is the server's end of the grant, given with the PIN step. */
  step(step: ActStep, expiresAt?: number): void;
  /** A wrong PIN: the flow stays on the same grant. */
  wrongPin(): void;
  /** The one end. The read, the grant and the PIN are gone before it is called. */
  result(result: ActResult): void;
}

export interface ActFlow {
  submitPin(pin: string): void;
  cancel(): void;
}

/**
 * One act by badge: read, then the personal PIN where asked, then the redeem. The act is applied by
 * the caller only on `done`. The read and the grant live in this closure and are wiped at the end.
 */
export function openScreenAct(
  deps: {
    api: ScreenActApi;
    claims: InputClaims;
    clock: Pick<ClockPort, 'now' | 'setTimeout' | 'clearTimeout'>;
  },
  act: ScreenAct,
  ui: ActUi,
): ActFlow {
  let done = false;
  let step: ActStep = 'listening';
  let grant: string | undefined;
  let release: (() => void) | null = null;
  const ctl = new AbortController();
  const call = { signal: ctl.signal };

  const finish = (result: ActResult) => {
    if (done) return;
    done = true;
    grant = undefined;
    ctl.abort();
    release?.();
    ui.result(result);
  };
  const refused = (e: unknown): ActResult => ({
    kind: 'refused',
    code: e instanceof ScanApiError ? e.code : 'network',
  });
  const go = (next: ActStep, expiresAt?: number) => {
    step = next;
    ui.step(next, expiresAt);
  };
  const redeem = async (id: string) => {
    try {
      const out = await deps.api.redeem({ grant: id, act }, call);
      finish({ kind: 'done', act: out.act });
    } catch (e) {
      finish(refused(e));
    }
  };
  const granted = (out: { grant: string; expiresAt: number; needsPin?: true }) => {
    grant = out.grant;
    if (out.needsPin) return go('pin', out.expiresAt);
    grant = undefined;
    void redeem(out.grant);
  };

  release = deps.claims.acquire('badge', {
    read(read: BadgeRead) {
      if (done || step !== 'listening') return;
      go('checking');
      deps.api
        .read({ act, read }, call)
        .then(granted)
        .catch((e) => finish(refused(e)));
    },
    reset: () => finish({ kind: 'cancelled' }),
  });
  if (!release) {
    done = true;
    ui.result({ kind: 'refused', code: 'INPUT_BUSY' });
    return { submitPin: () => undefined, cancel: () => undefined };
  }
  return {
    submitPin(pin) {
      const id = grant;
      if (done || step !== 'pin' || id === undefined) return;
      go('checking');
      deps.api
        .pin({ act, grant: id, pin }, call)
        .then((out) => {
          grant = undefined;
          void redeem(out.grant);
        })
        .catch((e) => {
          if (done) return;
          if (e instanceof ScanApiError && e.code === 'PIN_INVALID') {
            go('pin');
            return ui.wrongPin();
          }
          finish(refused(e));
        });
    },
    cancel: () => finish({ kind: 'cancelled' }),
  };
}
