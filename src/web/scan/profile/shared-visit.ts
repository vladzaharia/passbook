import type { ScanApi } from '../api/scan-api.ts';

/** Only the same reviewed proof may reconcile an uncertain admission, never another NFC read. */
export async function redeemShared(
  api: Pick<ScanApi, 'redeemPresentation'>,
  idempotencyKey: string,
  presentation: string,
  continuation: string,
  signal: AbortSignal,
) {
  const body = { idempotencyKey, presentation, continuation };
  const send = () => api.redeemPresentation(body, signal);
  const result = await send().catch((error: unknown) => {
    if (signal.aborted || (error as { status?: number })?.status !== 0) throw error;
    return send();
  });
  return result.kind === 'ok' && !!result.scanId && result.action?.kind === 'check_in';
}
