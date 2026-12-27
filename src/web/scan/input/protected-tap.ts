import type { PresentationReceipt } from '../../../shared/contracts/scan-credentials.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from './claim.ts';

type CaptureApi = Pick<
  ScanApi,
  'presentationIntent' | 'reservePresentation' | 'presentationStatus'
>;

/** A separate, explicitly armed sheet owns every input source. The only recovery request names the operation. */
export function beginProtectedTap(
  claims: InputClaims,
  api: CaptureApi,
  operation: { idempotencyKey: string; actionId: string },
  signal: AbortSignal,
  ready: () => void,
): Promise<PresentationReceipt> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const run = new AbortController();
    const end = () => {
      signal.removeEventListener('abort', abort);
      release?.();
    };
    const abort = () => {
      run.abort();
      end();
      reject(new Error('Presentation cancelled.'));
    };
    const failed = () => {
      end();
      reject(new Error('Check the presentation status.'));
    };
    let sent = false;
    let intent: Awaited<ReturnType<CaptureApi['presentationIntent']>> | undefined;
    const release = claims.acquire('presentation', {
      read(read) {
        if (
          sent ||
          !intent ||
          !('tag' in read) ||
          read.tag.source === 'keyboard' ||
          read.tag.incomplete ||
          !read.tag.ndef ||
          read.tag.uidRandom ||
          !read.tag.uid
        )
          return;
        sent = true;
        const capture = api.reservePresentation(
          { intent, evidence: { kind: 'sun', tag: read.tag } },
          run.signal,
        );
        void capture
          .catch(() => {
            if (run.signal.aborted) throw new Error('Presentation cancelled.');
            return api.presentationStatus(operation.idempotencyKey, run.signal);
          })
          .then((receipt) => {
            if (run.signal.aborted) return;
            end();
            resolve(receipt);
          }, failed);
      },
      reset: abort,
    });
    if (!release) return reject(new Error('Another read is active.'));
    signal.addEventListener('abort', abort, { once: true });
    void api
      .presentationIntent(operation, run.signal)
      .then((value) => {
        if (run.signal.aborted) return;
        intent = value;
        ready();
      })
      .catch(failed);
  });
}
