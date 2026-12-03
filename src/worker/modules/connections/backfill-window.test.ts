import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { DEFAULT_ANCHOR } from '../../connectors/demo/config.ts';
import { stampOf } from '../../connectors/demo/index.ts';
import { all, first } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { type Kit as PassKit, setupKit } from '../passes/pass-test-fixtures.ts';
import { resetDeps, setDeps } from './deps.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as service from './service.ts';
import { executeSync } from './sync-runner.ts';
import { publicResolver } from './test-kit.ts';

let kit: PassKit & { keyset: string };
beforeAll(async () => {
  const local = await setupKit();
  const keyset = await ensureCredentialRefKeyset(local.env.DB, local.env);
  await makeUser(local.fx, { id: 'admin-1' });
  kit = {
    ...local,
    ctx: createJobContext(local.env, 'connection-test', { clock: local.clock, log: local.ctx.log }),
    keyset,
  };
  resetDeps();
  setDeps({ sleep: async () => {}, resolver: publicResolver });
});

const at = (index: number) => stampOf({ anchor: undefined } as never, index);

describe('a windowed run', () => {
  it('imports only records dated inside the window and leaves the cursor alone', async () => {
    expect(at(0)).toBe(Date.parse(`${DEFAULT_ANCHOR}T00:00:00Z`));
    const dto = await service.create(kit.ctx, { type: 'user', id: 'admin-1' }, {
      orgId: kit.org.id,
      connectorType: 'demo',
      name: 'Window',
      config: { count: 6 },
      mode: 'poll',
      mapping: { memberName: { from: '/memberName' } },
      autoCreate: true,
      defaultTemplateId: kit.template.id,
    } as never);
    const id = 'window-run-1';
    const params = {
      connectionId: dto.id,
      orgId: kit.org.id,
      generation: 1,
      credentialKeysetCommitment: kit.keyset,
      trigger: 'admin' as const,
      runId: id,
      instanceId: id,
      // Indexes 2 and 3: `since` is inclusive, `until` exclusive.
      window: { since: at(2), until: at(4) },
    };
    await seedConnectionWorkflow(kit.ctx, params);
    await executeSync(kit.ctx, inlineStep(), params);
    const run = await first<{ created: number }>(
      kit.env.DB,
      'SELECT passes_created AS created FROM connection_runs WHERE id = ?',
      [id],
    );
    expect(run?.created).toBe(2);
    const refs = await all<{ external_ref: string }>(
      kit.env.DB,
      'SELECT external_ref FROM passes WHERE connection_id = ? ORDER BY external_ref',
      [dto.id],
    );
    expect(refs.map((r) => r.external_ref)).toEqual(['m-002', 'm-003']);
    const conn = await first<{ cursor: string | null }>(
      kit.env.DB,
      'SELECT cursor FROM connections WHERE id = ?',
      [dto.id],
    );
    expect(conn?.cursor).toBeNull();
  });
});
