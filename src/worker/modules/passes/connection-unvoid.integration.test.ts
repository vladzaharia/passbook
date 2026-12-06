import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { resetDeps, setDeps } from '../connections/deps.ts';
import { inlineStep, seedConnectionWorkflow } from '../connections/runtime-fixtures.ts';
import * as service from '../connections/service.ts';
import { executeSync } from '../connections/sync-runner.ts';
import { publicResolver } from '../connections/test-kit.ts';
import { bulkPassAction } from './bulk-actions.ts';
import { ensureCredentialRefKeyset } from './credential-keyset.ts';
import { type Kit as PassKit, setupKit } from './pass-test-fixtures.ts';

const actor = { type: 'user', id: 'admin-1' } as const;
let kit: PassKit & { credentialKeysetCommitment: string };
let n = 0;

beforeAll(async () => {
  const local = await setupKit();
  const credentialKeysetCommitment = await ensureCredentialRefKeyset(local.env.DB, local.env);
  const ctx = createJobContext(local.env, 'connection-test', {
    clock: local.clock,
    log: local.ctx.log,
  });
  await makeUser(local.fx, { id: 'admin-1' });
  kit = { ...local, ctx, credentialKeysetCommitment };
  resetDeps();
  setDeps({ sleep: async () => {}, resolver: publicResolver });
});

async function sync(connectionId: string) {
  const row = await first<{ generation: number }>(
    kit.env.DB,
    'SELECT generation FROM connections WHERE id = ?',
    [connectionId],
  );
  const id = `unvoid-${++n}`;
  const params = {
    connectionId,
    orgId: kit.org.id,
    generation: row?.generation ?? 1,
    credentialKeysetCommitment: kit.credentialKeysetCommitment,
    trigger: 'schedule' as const,
    runId: id,
    instanceId: id,
  };
  await seedConnectionWorkflow(kit.ctx, params);
  await executeSync(kit.ctx, inlineStep(), params);
  await kit.settle();
}

const passOf = (connectionId: string) =>
  first<{ id: string; status: string; sync_error_code: string | null }>(
    kit.env.DB,
    "SELECT id, status, sync_error_code FROM passes WHERE connection_id = ? AND external_ref = 'm-002'",
    [connectionId],
  );

describe('sync after a bulk unvoid', () => {
  it('keeps a restored pass active until sync next reports the record missing', async () => {
    const dto = await service.create(kit.ctx, actor, {
      orgId: kit.org.id,
      connectorType: 'demo',
      name: 'Demo',
      config: { count: 2 },
      mode: 'poll',
      onMissing: 'void',
      mapping: { memberName: { from: '/memberName' } },
      autoCreate: true,
      defaultTemplateId: kit.template.id,
    } as never);
    await sync(dto.id);
    const created = await passOf(dto.id);
    expect(created?.status).toBe('active');
    await service.update(kit.ctx, actor, dto.id, {
      config: { count: 2, missing: ['m-002'], revision: 1 },
    });
    await sync(dto.id);
    await sync(dto.id);
    const voided = await passOf(dto.id);
    expect(voided).toMatchObject({ status: 'voided', sync_error_code: 'RECORD_MISSING' });

    const scope = { orgId: kit.org.id, mode: 'live' as const, principal: 'session' as const };
    const input = {
      action: 'unvoid' as const,
      ids: [created?.id ?? ''],
      voidedBy: { connectionId: dto.id },
    };
    expect(await bulkPassAction(kit.ctx, actor, input, scope)).toEqual({ done: 1, skipped: [] });
    expect((await passOf(dto.id))?.status).toBe('active');

    // An incremental sync does not list the unchanged record again: the restored pass stays active.
    await sync(dto.id);
    expect(await passOf(dto.id)).toMatchObject({ status: 'active', sync_error_code: null });

    // A full re-list (a changed revision) finds the record gone again.
    await service.update(kit.ctx, actor, dto.id, {
      config: { count: 2, missing: ['m-002'], revision: 2 },
    });
    await sync(dto.id);
    await sync(dto.id);
    expect(await passOf(dto.id)).toMatchObject({
      status: 'voided',
      sync_error_code: 'RECORD_MISSING',
    });
  });
});
