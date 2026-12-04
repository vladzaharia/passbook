import { ApiError, isApiError } from '@/web/lib/errors.ts';
import type { UploadMode } from './upload-input.ts';

/** The certificate field a server code is fixed in, by how the material was given. */
function fieldFor(code: string, mode: UploadMode): string | undefined {
  if (code === 'P12_UNREADABLE') return 'pkcs12Password';
  if (code.startsWith('P12_')) return 'pkcs12Base64';
  if (code === 'KEY_MISMATCH') return mode === 'p12' ? 'pkcs12Base64' : 'privateKeyPem';
  if (code === 'PEM_INVALID' || code === 'CERT_EXPIRED') {
    return mode === 'p12' ? 'pkcs12Base64' : 'certificatePem';
  }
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
    fields: { [field]: cause.message },
  });
}
