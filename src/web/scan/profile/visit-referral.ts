import type { ScanApi } from '../api/scan-api.ts';
import type { ClockPort } from '../machine/ports.ts';
import { scanId } from '../platform/id.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';

export type ReferralApi = Pick<ScanApi, 'prepareProfileReferral' | 'cancelProfileReferral'>;

export function visitReferral(
  api: ReferralApi,
  clock: ClockPort,
  signal: AbortSignal,
  attempt: () => string | undefined,
) {
  let key: string | undefined;
  let issued: Awaited<ReturnType<ReferralApi['prepareProfileReferral']>> | undefined;
  const cancel = () => {
    if (!issued) return;
    const { dispatchRef } = issued;
    issued = undefined;
    // The server expires the dispatch even if this release is lost.
    void api
      .cancelProfileReferral({ dispatchRef })
      .catch(() => logNativeCode('scan.profile_referral_cancel_failed'));
  };
  signal.addEventListener('abort', cancel, { once: true });
  return async () => {
    if (signal.aborted) throw new DOMException('Visit closed.', 'AbortError');
    const id = attempt();
    if (!id) return null;
    key ??= scanId();
    issued ??= await api.prepareProfileReferral(id, { idempotencyKey: key }, { signal });
    if (signal.aborted || attempt() !== id || issued.expiresAt <= clock.now()) {
      cancel();
      throw new DOMException('Visit closed.', 'AbortError');
    }
    return issued;
  };
}
