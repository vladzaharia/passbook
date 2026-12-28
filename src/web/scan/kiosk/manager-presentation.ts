import { type TagRead, TagReadSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import {
  PresentationIntentRequestSchema,
  PresentationIntentSchema,
  PresentationReceiptSchema,
  PresentationRequestSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanRequest } from '../api/scan-api-support.ts';
import type { ManagerPresentation } from './manager-port.ts';

const path = '/kiosk/staff/profile-presentations';

// The manager lookup supplies the actual action. A guest's generic scan action cannot arm a reader.
export async function prepareManagerPresentation(
  request: ScanRequest,
  actionId: string,
  idempotencyKey: string,
  signal: AbortSignal,
  now: () => number,
  allowBasic = false,
) {
  if (actionId === 'auto') throw new Error('A specific action is required.');
  const operation = PresentationIntentRequestSchema.parse({ actionId, idempotencyKey });
  const call = { sensitive: true, retry: false, signal } as const;
  const intent = await request('POST', `${path}/intent`, PresentationIntentSchema, operation, call);
  signal.throwIfAborted();
  if (
    intent.actionId !== actionId ||
    intent.idempotencyKey !== idempotencyKey ||
    intent.expiresAt <= now()
  )
    throw new Error('The card request expired.');

  let sent = false;
  return async (tag: TagRead): Promise<ManagerPresentation> => {
    signal.throwIfAborted();
    if (
      sent ||
      intent.expiresAt <= now() ||
      !tag.uid ||
      tag.uidRandom ||
      tag.incomplete ||
      tag.source === 'keyboard' ||
      (!tag.ndef && (!allowBasic || tag.record))
    )
      throw new Error('A fresh card tap is required.');
    if (!tag.ndef) {
      TagReadSchema.parse(tag);
      sent = true;
      return { ...operation, basic: { uid: tag.uid }, expiresAt: intent.expiresAt };
    }
    const body = PresentationRequestSchema.parse({ intent, evidence: { kind: 'sun', tag } });
    sent = true;
    const result = await request('POST', path, PresentationReceiptSchema, body, call).catch(
      (error) => {
        signal.throwIfAborted();
        if (error instanceof ScanApiError && error.status >= 400 && error.status < 500) throw error;
        // An uncertain response can only be recovered by operation, never by resending evidence.
        return request(
          'POST',
          `${path}/status`,
          PresentationReceiptSchema,
          { idempotencyKey },
          call,
        );
      },
    );
    if (result.state !== 'reserved') throw new Error('The card was not reserved.');
    if (signal.aborted || result.expiresAt <= now()) {
      await cancelManagerPresentation(request, result.presentation);
      throw new Error('The card reservation expired.');
    }
    return { ...operation, reference: result.presentation, expiresAt: result.expiresAt };
  };
}

export async function cancelManagerPresentation(request: ScanRequest, presentation: string) {
  await request(
    'POST',
    `${path}/cancel`,
    PresentationReceiptSchema,
    { presentation },
    {
      sensitive: true,
      retry: false,
    },
  );
}
