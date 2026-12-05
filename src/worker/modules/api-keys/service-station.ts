import type { z } from 'zod';
import type { CreateApiKeySchema } from '../../../shared/contracts/index.ts';
import { effectiveScopes } from '../../platform/api-scopes.ts';
import { ForbiddenError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ApiKeyAuthority } from './access.ts';
import { keysetOf } from './repo-family.ts';

export const stationKeysetRequired = (station = true) =>
  new ValidationError(
    station
      ? 'Pick the keyset this station programs on.'
      : 'A keyset needs the nfc:program scope alone.',
    [{ path: 'keysetId', message: station ? 'Required.' : 'Not needed.' }],
    'API_KEY_KEYSET_REQUIRED',
  );

/** A key that holds `nfc:program` without `nfc:keys`. */
export const isStationKey = (scopes: readonly string[]) =>
  scopes.includes('nfc:program') && !scopes.includes('nfc:keys');

/**
 * A station key (`nfc:program` without `nfc:keys`) programs on one keyset and must name it; a key that holds
 * `nfc:keys` stays unbound. A child of a bound key stays on its parent's keyset. Returns the keyset to bind.
 */
export async function assertStationKeyset(
  ctx: ServiceContext,
  authority: ApiKeyAuthority,
  input: z.infer<typeof CreateApiKeySchema>,
  mode: Parameters<typeof effectiveScopes>[2],
): Promise<string | undefined> {
  const held = effectiveScopes(input.scopes, input.roles, mode);
  const station = isStationKey(held);
  const keysetId = input.keysetId;
  if (station !== (keysetId !== undefined)) throw stationKeysetRequired(station);
  if (station && authority.kind === 'api_key') {
    const parentKeyset = await keysetOf(ctx.env.DB, authority.keyId);
    if (parentKeyset === null) throw stationKeysetRequired();
    if (parentKeyset !== keysetId)
      throw new ForbiddenError(
        'A key cannot hold scopes beyond your own access.',
        'API_KEY_SCOPE_EXCEEDS_CREATOR',
      );
  }
  return keysetId;
}
