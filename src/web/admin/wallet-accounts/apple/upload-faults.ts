import { ApiError, isApiError } from '@/web/lib/errors.ts';
import type { UploadMode } from './upload-input.ts';

/** The codes `identities/cert.ts` raises for the material itself; each is fixed at the certificate step. */
const CERT_CODES = new Set([
  'PEM_INVALID',
  'CERT_INVALID',
  'CERT_MISSING',
  'CERT_NOT_PASS_TYPE',
  'CERT_NOT_YET_VALID',
  'CERT_EXPIRED',
  'CERT_CHAIN_INVALID',
  'CERT_CHAIN_EXPIRED',
]);

/** The certificate field a server code is fixed in, by how the material was given. */
function fieldFor(code: string, mode: UploadMode): string | undefined {
  if (code === 'P12_UNREADABLE') return 'pkcs12Password';
  if (code.startsWith('P12_')) return 'pkcs12Base64';
  if (code.startsWith('KEY_')) return mode === 'p12' ? 'pkcs12Base64' : 'privateKeyPem';
  if (CERT_CODES.has(code)) return mode === 'p12' ? 'pkcs12Base64' : 'certificatePem';
  return undefined;
}

/**
 * The server rejects the certificate at the upload, with a code and no field. This puts the
 * message on the field that fixes it, so the wizard goes back to the certificate step (`fieldStep`).
 */
export function certificateFault(cause: unknown, mode: UploadMode): unknown {
  if (!isApiError(cause) || Object.keys(cause.fields).length > 0) return cause;
  const field = fieldFor(cause.code, mode);
  if (!field) return cause;
  return new ApiError({
    status: cause.status,
    code: cause.code,
    title: cause.title,
    detail: cause.message,
    ...(cause.requestId ? { requestId: cause.requestId } : {}),
    issues: cause.issues,
    fields: { [field]: cause.message },
  });
}
