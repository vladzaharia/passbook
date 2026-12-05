import type { ServiceContext } from '../../platform/service-context.ts';
import { snapshotWalletCredentialContext } from './account-service.ts';
import { upsertGoogleGenericObject } from './google-rest.ts';
import { upsertGoogleObject } from './google-rest-typed.ts';
import type { WalletRuntimeScope } from './runtime-core.ts';
import { type GoogleRuntimeObjectInput, objectScope, withGoogleRest } from './runtime-google.ts';

export async function upsertGoogleRuntimeObject(
  ctx: ServiceContext,
  scope: WalletRuntimeScope,
  input: GoogleRuntimeObjectInput,
): Promise<void> {
  // Schema 1 is never published to Google; refuse rather than leave a stale code behind.
  if (input.type === undefined && input.replaceCodes) {
    throw new Error('Rolling codes need a schema 2 Google object.');
  }
  ctx = snapshotWalletCredentialContext(ctx);
  await withGoogleRest(
    ctx,
    scope,
    input.assertCurrent,
    'google-object',
    input.onProviderResponse,
    (rest, s) =>
      input.type === undefined
        ? upsertGoogleGenericObject(rest, objectScope(s, input), input.projection)
        : upsertGoogleObject(
            rest,
            input.type,
            objectScope(s, input),
            input.projection,
            input.replaceCodes,
          ),
  );
}
