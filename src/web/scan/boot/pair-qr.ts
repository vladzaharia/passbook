import { crockfordCode } from '../../ui/code-field.tsx';

export const PAIR_CODE_LENGTH = 10;
/** Polaris ID, back to the scanner. */
export const POLARIS_SIGN_IN_HREF = '/auth/oidc/start?next=%2Fscan';

const CODE = /^[0-9A-Za-z\s-]+$/;

/**
 * What a scanned QR carries: a bare pairing code, or a link with `#pair=<code>`. Returns the
 * normalised 10-character code, or null for anything else.
 */
export function parsePairQr(text: string): string | null {
  const raw = text.trim();
  if (!raw || raw.length > 256) return null;
  let candidate = raw;
  const hash = raw.indexOf('#');
  if (hash >= 0 || /^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    const params = new URLSearchParams(hash >= 0 ? raw.slice(hash + 1) : '');
    const value = params.get('pair');
    if (!value) return null;
    candidate = value;
  }
  if (!CODE.test(candidate)) return null;
  const code = crockfordCode(candidate, PAIR_CODE_LENGTH + 1);
  return code.length === PAIR_CODE_LENGTH ? code : null;
}
