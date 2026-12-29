import { z } from 'zod';
import { TimestampSchema } from '../../../src/shared/contracts/common.ts';
import {
  type RecordPin,
  RecordPinSchema,
  type RecordSigner,
  ReservedRecordSchema,
} from '../../../src/shared/contracts/record-custody.ts';
import { issuedFromMs, parseRecordBody, recordExpiresMs } from '../../../src/shared/tag-record.ts';
import { recordId, recordSignedInput, TAG_TECH } from '../../../src/shared/tag-record-sign.ts';

// Keys for catalogs, snapshots and other environments cannot be loaded by this service.
const Keyring = z
  .array(
    RecordPinSchema.extend({
      scope: RecordPinSchema.shape.scope.extend({
        orgId: z.uuid(),
        profile: z.literal('basic'),
      }),
      purpose: z.literal('record'),
      retireAfter: TimestampSchema,
      privateKey: z
        .string()
        .min(80)
        .max(768)
        .regex(/^[A-Za-z0-9_-]+$/),
    }),
  )
  .min(1)
  .max(16);

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (ch) =>
    ch.charCodeAt(0),
  );
}

async function keyFor(secret: string | undefined, pin: RecordPin, now: number) {
  if (!secret || secret.length > 16384 || pin.scope.profile !== 'basic') return null;
  const keys = Keyring.parse(JSON.parse(secret));
  if (
    new Set(keys.map((k) => k.publicKey)).size !== keys.length ||
    new Set(keys.map((k) => k.privateKey)).size !== keys.length ||
    new Set(keys.map((k) => k.signerRef)).size !== keys.length
  )
    return null;
  const key = keys.find((k) => k.signerRef === pin.signerRef);
  if (
    !key ||
    key.kid !== pin.kid ||
    key.publicKey !== pin.publicKey ||
    key.validFrom !== pin.validFrom ||
    key.validUntil !== pin.validUntil ||
    key.retireAfter < key.validUntil ||
    now < key.validFrom ||
    now >= key.validUntil ||
    key.scope.orgId !== pin.scope.orgId ||
    key.scope.mode !== pin.scope.mode ||
    key.scope.epoch !== pin.scope.epoch ||
    key.scope.audience !== pin.scope.audience
  )
    return null;
  return crypto.subtle.importKey(
    'pkcs8',
    decode(key.privateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

const unavailable = () => new Error('Record issuer unavailable.');

export function issuer(secret: string | undefined, now: number): RecordSigner {
  return {
    async ready(pin) {
      try {
        return !!(await keyFor(secret, RecordPinSchema.parse(pin), now));
      } catch {
        // A malformed or unreadable key must not charge a reservation or disclose the secret.
        return false;
      }
    },
    async sign(request) {
      try {
        const job = ReservedRecordSchema.parse(request);
        const header = parseRecordBody(job.body);
        const context = {
          orgId: job.scope.orgId,
          mode: job.scope.mode,
          tech: TAG_TECH.type2,
          uid: job.uid,
        };
        const minute = issuedFromMs(now);
        if (
          job.step !== 1 ||
          job.scope.profile !== 'basic' ||
          job.uid.startsWith('08') ||
          header.kid !== job.kid ||
          !header.serial ||
          header.ttlHours > 8 ||
          header.issued > minute ||
          minute - header.issued > 1 ||
          recordExpiresMs(header) > job.validUntil ||
          (await recordId(context, job.body)) !== job.digest
        )
          throw unavailable();
        const key = await keyFor(secret, job, now);
        if (!key) throw unavailable();
        const signature = await crypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          key,
          new Uint8Array(recordSignedInput(context, job.body)),
        );
        return new Uint8Array(signature);
      } catch {
        // Only a fixed error crosses the RPC boundary. The caller verifies and commits the response.
        throw unavailable();
      }
    },
  };
}
