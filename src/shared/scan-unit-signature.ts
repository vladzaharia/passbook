import {
  type SignedUnit,
  type UnitAllocation,
  UnitAllocationSchema,
  type UnitClose,
  type UnitReceipt,
} from './contracts/scan-unit-allocation.ts';
import { bytesToHex, hexToBytes, recordFromBase64Url } from './tag-record.ts';

const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
export const unitManifestInput = (m: UnitAllocation) =>
  bytes(['PB-UNIT-1', UnitAllocationSchema.parse(m)]);
export const unitEventInput = (r: Omit<UnitReceipt, 'signature'>) =>
  bytes([
    'PB-UNIT-RECEIPT-1',
    r.allocationId,
    r.generation,
    r.sequence,
    r.operationKey,
    r.at,
    r.unitDigest,
  ]);
export const unitCloseInput = (r: Omit<UnitClose, 'signature'>) =>
  bytes([
    'PB-UNIT-CLOSE-1',
    r.allocationId,
    r.generation,
    r.sequence,
    r.frozenAt,
    r.receipt?.signature ?? null,
  ]);

export async function unitSignature(key: CryptoKey, body: Uint8Array) {
  return bytesToHex(new Uint8Array(await crypto.subtle.sign(algorithm, key, body as BufferSource)));
}
export async function verifyUnitSignature(publicKey: string, body: Uint8Array, signature: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    recordFromBase64Url(publicKey) as BufferSource,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify(
    algorithm,
    key,
    hexToBytes(signature) as BufferSource,
    body as BufferSource,
  );
}

export function verifyUnitLease(lease: SignedUnit, pinned: string) {
  return (
    lease.manifest.issuerKey === pinned &&
    verifyUnitSignature(pinned, unitManifestInput(lease.manifest), lease.signature)
  );
}
