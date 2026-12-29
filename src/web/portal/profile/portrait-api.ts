import {
  PORTRAIT_BYTES,
  PortraitHistorySchema,
  PortraitLeaseSchema,
} from '@/shared/contracts/person-portraits.ts';
import { SavedProfileSchema } from '@/shared/contracts/person-profile.ts';
import { toBase64 } from '@/shared/designer-ops/images.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';

const path = '/api/v1/me/profile/photos';
const headers = (userId: string) => ({ 'x-passbook-account': userId });

export function portraits(userId: string, signal: AbortSignal) {
  return api.get(path, PortraitHistorySchema, {
    headers: headers(userId),
    signal,
    timeoutMs: PAGE_FETCH_TIMEOUT_MS,
  });
}

export async function portraitImage(userId: string, id: string, signal: AbortSignal) {
  const response = await fetch(`${path}/${encodeURIComponent(id)}`, {
    headers: headers(userId),
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
  });
  if (!response.ok || response.headers.get('content-type') !== 'image/png')
    throw new Error('Photo unavailable.');
  const image = await response.blob();
  if (image.size > PORTRAIT_BYTES) throw new Error('Photo unavailable.');
  return image;
}

export async function savePortrait(
  userId: string,
  etag: string,
  signal: AbortSignal,
  file: File | null,
) {
  const opts = {
    headers: headers(userId),
    signal,
    ifMatch: etag,
    timeoutMs: PAGE_FETCH_TIMEOUT_MS,
  };
  if (!file) return api.deleteJson('/api/v1/me/profile/photo', SavedProfileSchema, opts);
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size * 4 > PORTRAIT_BYTES * 3)
    throw new Error('Choose a PNG or JPEG up to 1 MB.');
  const image = toBase64(new Uint8Array(await file.arrayBuffer()));
  if (signal.aborted) throw signal.reason;
  const lease = await api.post(path, PortraitLeaseSchema, undefined, opts);
  return api.put(`${path}/${encodeURIComponent(lease.id)}`, SavedProfileSchema, { image }, opts);
}
