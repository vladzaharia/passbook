import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession } from '../../../../test/helpers/index.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { authorizeConnection, type ConnectionAuthority } from './access.ts';
import * as actions from './actions.ts';
import { csvBody } from './files-fixtures.ts';
import { createDraft } from './files-service.ts';
import { getConnection } from './repo.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as schedule from './schedule.ts';
import * as service from './service.ts';
import { executeSync } from './sync-runner.ts';
import { addMembership, createDemo, type Kit, linkedPass, makeKit } from './test-kit.ts';

let kit: Kit;
let authority: ConnectionAuthority;
let n = 0;
afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  kit = await makeKit();
  vi.spyOn(actions, 'syncNow').mockResolvedValue({ runId: 'applied-run' } as never);
  vi.spyOn(schedule, 'startSync').mockResolvedValue({
    runId: 'relist-run',
    workflowInstanceId: 'relist-run',
  });
  await addMembership(kit, kit.actor.id, ['integration_admin']);
  const fixture = await makeSession(kit, { userId: kit.actor.id });
  const session = (await createSessionStore(kit.env, kit.clock).resolve(
    fixture.cookieValue,
  )) as SessionAuth;
  authority = await authorizeConnection(kit.sctx, session, kit.org.id, 'integrations:manage');
});

async function sync(connectionId: string) {
  const conn = await getConnection(kit.env.DB, connectionId);
  const runId = `gate-run-${++n}`;
  const params = {
    connectionId,
    orgId: kit.org.id,
    generation: conn?.generation ?? 1,
    credentialKeysetCommitment: kit.credentialKeysetCommitment,
    trigger: 'admin' as const,
    runId,
    instanceId: runId,
  };
  await seedConnectionWorkflow(kit.sctx, params);
  await executeSync(kit.sctx, inlineStep(), params);
  return (await getConnection(kit.env.DB, connectionId))?.cursor ?? null;
}

/** A stored selection that leaves out the connection's own object, as a later edit would. */
const turnOff = (id: string) =>
  run(kit.env.DB, "UPDATE connections SET objects = '[]' WHERE id = ?", [id]);

describe('object gate on sync paths', () => {
  it('applies a polling connector record while its object is on', async () => {
    const dto = await createDemo(kit, { config: { count: 2 } });
    await linkedPass(kit, dto.id, 'm-001');
    await sync(dto.id);
    expect(kit.seams.applied.map((a) => a.connectionId)).toEqual([dto.id]);
  });

  it('applies and creates nothing from a polling connector whose object is off', async () => {
    const dto = await createDemo(kit, {
      config: { count: 3 },
      autoCreate: true,
      defaultTemplateId: kit.templateId,
    });
    await linkedPass(kit, dto.id, 'm-001');
    await turnOff(dto.id);
    await sync(dto.id);
    expect(kit.seams.applied).toEqual([]);
    expect(kit.seams.created).toEqual([]);
  });

  it('does not offer an ignored polling record again on the next sync', async () => {
    const dto = await createDemo(kit, { config: { count: 3 } });
    await linkedPass(kit, dto.id, 'm-001');
    await turnOff(dto.id);
    expect(await sync(dto.id)).toBe('0:3');
    const second = await sync(dto.id);
    expect(second).toBe('0:3');
    expect(kit.seams.applied).toEqual([]);
  });

  it('applies and creates nothing from a file import whose object is off', async () => {
    const draft = await createDraft(
      kit.sctx,
      kit.actor,
      authority,
      csvBody([
        ['id', 'name'],
        ['m-1', 'Name m-1'],
        ['m-2', 'Name m-2'],
      ]),
    );
    const dto = await service.create(kit.sctx, kit.actor, {
      orgId: kit.org.id,
      connectorType: 'file-upload',
      name: 'Members file',
      config: { idColumn: '/id' },
      mode: 'manual',
      fileId: draft.id,
      mapping: { memberName: { from: '/name' } },
    } as never);
    await linkedPass(kit, dto.id, 'm-1');
    await turnOff(dto.id);
    const cursor = await sync(dto.id);
    expect(cursor).not.toBeNull();
    expect(kit.seams.applied).toEqual([]);
    expect(kit.seams.created).toEqual([]);
    expect(await sync(dto.id)).toBe(cursor);
    expect(kit.seams.applied).toEqual([]);
  });
});
