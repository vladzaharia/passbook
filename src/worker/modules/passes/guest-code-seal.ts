import type { PassJson, Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import {
  credentialAad,
  decryptSecretText,
  type Envelope,
  encryptSecret,
  keyedDigest,
  loadKekRing,
} from '../../platform/crypto.ts';
import { UnavailableError, ValidationError } from '../../platform/errors.ts';
import { type SecretKind, stripSecret } from './scan-code-at-rest.ts';

/**
 * A kiosk guest code is stored as a digest row and a sealed copy. The pass's personalization and stored
 * JSON hold one fixed mark in its place; the build puts the code there for signing only.
 */
export const GUEST_CODE_SENTINEL = '[[pb-guest-code]]';
/** No value but the mark in the guest code input may contain this. */
export const GUEST_CODE_PREFIX = '[[pb-guest-code';

export const GUEST_CODE_KIND: SecretKind = {
  sentinel: GUEST_CODE_SENTINEL,
  reserved: () => new ValidationError('That value is reserved.', [], 'GUEST_CODE_RESERVED'),
};

const KIND = 'guest-code';

/** The sealed copy of a guest code and the digest the kiosk looks it up by. */
export interface GuestCodeSeal {
  envelope: Envelope;
  digest: string;
}

/** A seal as stored: the mode its digest is scoped to comes with it. */
export interface StoredGuestCodeSeal extends GuestCodeSeal {
  mode: Mode;
}

/** The digest a code is stored and looked up by: scoped to the org and mode, so no two orgs share a row. */
export const guestCodeDigest = (env: object, orgId: string, mode: Mode, code: string) =>
  keyedDigest(env, 'guest-code.v1', `${orgId}\n${mode}\n${code}`);

/** Seals a guest code to its pass and org. */
export async function sealGuestCode(
  env: object,
  code: string,
  owner: { passId: string; orgId: string; digest: string },
): Promise<GuestCodeSeal> {
  return {
    digest: owner.digest,
    envelope: await encryptSecret(
      await loadKekRing(env),
      code,
      credentialAad(owner.passId, owner.orgId, KIND),
    ),
  };
}

export const guestSealMissing = () =>
  new UnavailableError(
    'The guest code is not available. Try again later.',
    'GUEST_CODE_SEAL_MISSING',
  );

/**
 * The guest code of a pass, opened from its seal. A missing or unreadable seal, or an opened code whose
 * digest is not the stored one, is `GUEST_CODE_SEAL_MISSING`. The only decrypt.
 */
export async function revealGuestCode(
  env: object,
  pass: { id: string; orgId: string },
  seal: StoredGuestCodeSeal | null,
): Promise<string> {
  if (!seal) throw guestSealMissing();
  let code: string;
  try {
    code = await decryptSecretText(
      await loadKekRing(env),
      seal.envelope,
      credentialAad(pass.id, pass.orgId, KIND),
    );
  } catch {
    throw guestSealMissing();
  }
  if ((await guestCodeDigest(env, pass.orgId, seal.mode, code)) !== seal.digest)
    throw guestSealMissing();
  return code;
}

const hasPrefix = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.toLowerCase().includes(GUEST_CODE_PREFIX)
    : value !== null &&
      typeof value === 'object' &&
      JSON.stringify(value).toLowerCase().includes(GUEST_CODE_PREFIX);

/** Refuses the mark's prefix in a built JSON: the only mark in a stored JSON is the one the redaction writes. */
export function assertNoGuestMark(json: unknown): void {
  if (hasPrefix(json)) throw GUEST_CODE_KIND.reserved();
}

/** True when a personalization holds the mark: the pass has a sealed guest code. */
export const hasGuestMark = (input: Personalization): boolean =>
  Object.values(input).includes(GUEST_CODE_SENTINEL);

/**
 * The input a build reads: the mark in the guest code input (`field`) is replaced by `code` (empty when the
 * caller has none). The prefix is refused in every other value, and in the field beyond the mark itself.
 */
export function guestBuildInput(
  input: Personalization,
  field: string | undefined,
  code: string | undefined,
): Personalization {
  let out = input;
  for (const [key, value] of Object.entries(input)) {
    if (key === field && value === GUEST_CODE_SENTINEL) {
      out = { ...out, [key]: code ?? '' };
    } else if (hasPrefix(value)) throw GUEST_CODE_KIND.reserved();
  }
  return out;
}

/** The mark mapped to "": what a reader that is not shown the code gets. */
export function stripGuestInput(input: Personalization): Personalization {
  if (!hasGuestMark(input)) return input;
  return Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k, v === GUEST_CODE_SENTINEL ? '' : v]),
  );
}

/** A stored pass JSON with the guest code's place left empty. */
export function stripGuestJson<T extends PassJson>(json: T): T {
  return stripSecret(GUEST_CODE_KIND, json) as T;
}
