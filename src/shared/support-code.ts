const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The code a person reads out to support: `XXX-XXX`, 30 bits of an FNV-1a hash of the request id in
 * Crockford base32. It is derived from the request id alone and carries nothing else.
 */
export function supportCode(requestId: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < requestId.length; i++) {
    hash ^= requestId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const bits = hash & 0x3fffffff;
  let out = '';
  for (let shift = 25; shift >= 0; shift -= 5) out += ALPHABET[(bits >>> shift) & 31];
  return `${out.slice(0, 3)}-${out.slice(3)}`;
}

/** A Worker version id fit for a header or an HTML attribute, else undefined. */
export function safeBuildId(id: string | undefined): string | undefined {
  return id && /^[0-9A-Za-z._-]{1,64}$/.test(id) ? id : undefined;
}
