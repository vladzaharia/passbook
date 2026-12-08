import { ApiError } from './errors.ts';

/** Narrows a `blob: true` response to its file, or fails as an invalid response. */
export function expectBlob(value: unknown, path: string): Blob {
  if (!(value instanceof Blob)) {
    throw new ApiError({
      status: 502,
      code: 'invalid_response',
      detail: `Unexpected response from ${path.split('?')[0]}.`,
    });
  }
  return value;
}
