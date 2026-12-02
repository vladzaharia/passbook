import { Hono } from 'hono';
import type { GoogleWalletCredentials } from '../../../shared/contracts/wallet-providers.ts';
import { denyAllStores, type SessionAuth } from '../../platform/auth.ts';
import { type AppBindings, requestContext } from '../../platform/context.ts';
import { batch, first, stmt } from '../../platform/db.ts';
import { handleError } from '../../platform/error-handler.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createLogger } from '../../platform/log.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import type { Kit } from '../passes/pass-test-fixtures.ts';
import type { Pass } from '../passes/repo.ts';
import { readGoogleCallbackVerification } from './account-service.ts';
import { googleCallbackUrl } from './google-callback-binding.ts';
import { googleObjectIds } from './google-ids.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { googleCallbackRoutes } from './routes-google-callbacks.ts';
import { seedHistoricalProviderInstance } from './runtime-historical-fixtures.ts';
import { historicalGoogleRelease } from './runtime-integration-fixtures.ts';

export interface OfferKit {
  kit: Kit;
  pass: Pass;
  auth: SessionAuth;
  google: GoogleWalletCredentials;
}
export interface CallbackFixture {
  f: OfferKit;
  account: { id: string; revision: number };
  instance: { id: string };
  classId: string;
  objectId: string;
  credentialKeysetCommitment: string;
  credentialGeneration: number;
  releaseId: string;
  callbackUrl: string;
}

export async function fixtureOn(
  db: D1Database,
  options: { legacyBinding?: boolean } = {},
): Promise<CallbackFixture> {
  // Model a pre-existing, independently reviewed release without current publisher proof.
  const f = await setupWalletOfferKit({
    google: 'configured',
    samsung: 'absent',
    holderEmail: 'old@example.test',
    db,
  });
  const credentialKeysetCommitment = await requireCredentialRefKeyset(f.kit.env.DB, f.kit.env);
  const account = await first<{ id: string; revision: number }>(
    f.kit.env.DB,
    "SELECT id, revision FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'live' AND provider = 'google'",
    [f.pass.orgId],
  );
  if (!account) throw new Error('Missing Google fixture account.');
  const verification = await readGoogleCallbackVerification(f.kit.ctx, {
    orgId: f.pass.orgId,
    mode: 'live',
    accountId: account.id,
    accountRevision: account.revision,
  });
  if (!verification) throw new Error('Missing Google fixture verification identity.');
  const releaseId = await historicalGoogleRelease(f);
  const instance = { id: f.kit.ctx.ids.id() };
  const credentialGeneration = 1;
  const { classId, objectId } = await googleObjectIds(
    verification.issuerId,
    verification.objectIdHmacKey,
    {
      tenantId: f.pass.orgId,
      mode: 'live',
      releaseId,
      passId: f.pass.id,
      credentialGeneration,
      channelEpoch: 1,
    },
  );
  const now = f.kit.clock.now();
  const operationId = f.kit.ctx.ids.id();
  await seedHistoricalProviderInstance(f.kit.env.DB, {
    id: instance.id,
    passId: f.pass.id,
    orgId: f.pass.orgId,
    mode: 'live',
    provider: 'google',
    credentialGeneration,
    credentialKeysetCommitment,
    accountId: account.id,
    releaseId,
    operationId,
    now,
    upsert: { requestHash: await sha256Hex(operationId), state: 'succeeded' },
  });
  const binding = stmt(
    f.kit.env.DB,
    `INSERT INTO wallet_google_callback_bindings
    (instance_id, account_id, class_id_hash, object_id_hash, created_at, credential_keyset_commitment)
    VALUES (?, ?, ?, ?, ?, ?)`,
    [
      instance.id,
      account.id,
      await sha256Hex(classId),
      await sha256Hex(objectId),
      now,
      options.legacyBinding ? null : credentialKeysetCommitment,
    ],
  );
  if (options.legacyBinding) {
    // Model an already-present pre-migration row without relaxing the current insert guard.
    const trigger = await first<{ sql: string }>(
      f.kit.env.DB,
      "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'wallet_provider_generation_google_binding'",
    );
    if (!trigger?.sql) throw new Error('Missing Google binding insert guard.');
    await batch(f.kit.env.DB, [
      stmt(f.kit.env.DB, 'DROP TRIGGER wallet_provider_generation_google_binding'),
      binding,
      stmt(f.kit.env.DB, trigger.sql),
    ]);
  } else {
    await binding.run();
  }
  return {
    f,
    account,
    instance,
    releaseId,
    classId,
    objectId,
    credentialGeneration,
    credentialKeysetCommitment,
    callbackUrl: googleCallbackUrl(f.kit.ctx, account.id),
  };
}

export function callbackApp(f: OfferKit, logs: string[] = []) {
  const app = new Hono<AppBindings>();
  app.use(
    '*',
    requestContext({
      stores: denyAllStores,
      clock: f.kit.clock,
      logger: (base) => createLogger(base, { sink: (line) => logs.push(line) }),
    }),
  );
  app.onError(handleError);
  app.route('/wallet/v1/google', googleCallbackRoutes);
  return app;
}
