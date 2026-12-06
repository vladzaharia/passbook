import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { markPassMissing } from './connection-passes.ts';
import { createPassFromConnection } from './connection-passes-create.ts';
import { ensureCredentialRefKeyset, requireCredentialRefKeyset } from './credential-keyset.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';

/** A kit with live connection passes: `connectionPass` creates one, `syncVoid` voids it the way a sync does. */
export async function setupVoidKit() {
  const kit: Kit = await setupKit();
  const release = await requireApprovedRelease(
    kit.ctx,
    kit.template.id,
    kit.org.id,
    'live',
    'apple',
  );
  const keyset = await ensureCredentialRefKeyset(kit.env.DB, kit.env);

  const connection = async (): Promise<string> => {
    const id = kit.fx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO connections (id, org_id, connector_type, name, generation, created_at, updated_at)
       VALUES (?, ?, 'demo', 'c', 1, 1, 1)`,
      [id, kit.org.id],
    );
    return id;
  };

  const connectionPass = async (connectionId: string, externalRef: string): Promise<string> =>
    (
      await createPassFromConnection(jobCtxOf(kit), {
        orgId: kit.org.id,
        templateId: kit.template.id,
        expectedRelease: {
          id: release.id,
          generation: release.generation,
          version: release.version,
        },
        mode: 'live',
        generation: 1,
        credentialKeysetCommitment: keyset,
        expectedConnectionMode: 'poll',
        connectionId,
        externalRef,
        sendEmail: false,
        fields: { memberName: externalRef },
      })
    ).passId;

  const snapshot = async (passId: string) => {
    const pass = await getPass(kit.env.DB, passId);
    if (!pass?.connectionId || !pass.externalRef) throw new Error('Not a connection pass');
    return {
      passId,
      orgId: pass.orgId,
      identityId: pass.identityId,
      templateId: pass.templateId,
      templateVersion: pass.templateVersion,
      releaseId: pass.releaseId,
      mode: 'live' as const,
      status: pass.status,
      expectedVersion: pass.version,
      ownerUserId: pass.ownerUserId,
      linkGeneration: pass.linkGeneration,
      credentialGeneration: pass.credentialGeneration,
      lifecycleGeneration: pass.lifecycleGeneration,
      credentialKeysetCommitment: await requireCredentialRefKeyset(kit.env.DB, kit.env),
      transferPending: false,
      connectionId: pass.connectionId,
      externalRef: pass.externalRef,
      generation: 1,
      expectedConnectionMode: 'poll' as const,
    };
  };

  const markMissing = async (
    passId: string,
    mode: 'flag' | 'void',
    code: 'RECORD_MISSING' | 'RECORD_VOIDED' = 'RECORD_MISSING',
  ) => markPassMissing(jobCtxOf(kit), await snapshot(passId), mode, code);

  return { kit, connection, connectionPass, markMissing };
}
