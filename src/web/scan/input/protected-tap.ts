import type {
  PresentationIntent,
  PresentationReceipt,
} from '../../../shared/contracts/scan-credentials.ts';
import type { SharedReaderEnvelope } from '../../../shared/contracts/shared-sun-presentation.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from './claim.ts';

type CaptureApi = Pick<
  ScanApi,
  'presentationIntent' | 'reservePresentation' | 'presentationStatus'
>;

type TapOperation = { idempotencyKey: string; actionId: string };

export function protectedTapFor(claims: InputClaims, api: CaptureApi) {
  return (operation: TapOperation, signal: AbortSignal, ready: () => void) =>
    beginProtectedTap(claims, api, operation, signal, ready);
}

export interface SharedTap {
  /** From a separately qualified phone, with a pinned private issuer. */
  capture(intent: PresentationIntent, signal: AbortSignal): Promise<SharedReaderEnvelope>;
  reserve: ScanApi['reserveSharedPresentation'];
}

/** A separate, explicitly armed sheet owns every input source. The only recovery request names the operation. */
export function beginProtectedTap(
  claims: InputClaims,
  api: CaptureApi,
  operation: TapOperation,
  signal: AbortSignal,
  ready: () => void,
  shared?: SharedTap,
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
    const recover = (capture: Promise<PresentationReceipt>) => {
      void capture
        .catch((error: unknown) => {
          if (shared && (error as { status?: number })?.status !== 0) throw error;
          if (run.signal.aborted) throw new Error('Presentation cancelled.');
          return api.presentationStatus(operation.idempotencyKey, run.signal);
        })
        .then((receipt) => {
          if (run.signal.aborted) return;
          if (shared && receipt.expiresAt !== intent?.expiresAt) return failed();
          end();
          resolve(receipt);
        }, failed);
    };
    const release = claims.acquire('presentation', {
      read(read) {
        if (
          shared ||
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
        recover(capture);
      },
      reset: abort,
    });
    if (!release) return reject(new Error('Another read is active.'));
    signal.addEventListener('abort', abort, { once: true });
    void api
      .presentationIntent(operation, run.signal)
      .then((value) => {
        if (run.signal.aborted) return;
        if (
          shared &&
          (value.idempotencyKey !== operation.idempotencyKey ||
            value.actionId !== operation.actionId)
        )
          return failed();
        intent = value;
        ready();
        if (shared) {
          sent = true;
          void shared.capture(value, run.signal).then((sealed) => {
            if (!run.signal.aborted) recover(shared.reserve({ intent: value, sealed }, run.signal));
          }, failed);
        }
      })
      .catch(failed);
  });
}
