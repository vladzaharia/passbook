import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { defineOperationKind } from '../../../shared/operations/define.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { ORG_KIND, registerTestKinds } from './operations-test-fixtures.ts';
import { terminateOrgWorkflows } from './org-suspend.ts';
import { type OperationRunner, registerOperationKind } from './registry.ts';
import { rowById } from './repo.ts';
import { setWorkflowInstance } from './repo-write.ts';
import { startOperation } from './start.ts';

const lifecycle = defineOperationKind({
  ...ORG_KIND,
  kind: 'org.test_lifecycle',
  dedupe: (s) => `lc:${s.k}`,
});
const keeper = defineOperationKind({
  ...ORG_KIND,
  kind: 'test.keeper',
  keepOnSuspend: true,
  dedupe: (s) => `keep:${s.k}`,
});

let kit: Kit;
let undo: Array<() => void>;
const terminate = vi.fn<(id: string) => Promise<void>>(async () => {});
const runner: OperationRunner = {
  run: async () => {},
  workflow: async (_ctx, id) => ({
    status: async () => ({ status: 'running' }),
    terminate: () => terminate(id),
  }),
};

beforeEach(async () => {
  terminate.mockReset();
  terminate.mockResolvedValue(undefined);
  kit = await setupKit();
  undo = [
    registerTestKinds(runner),
    registerOperationKind(lifecycle, runner),
    registerOperationKind(keeper, runner),
  ];
});
afterEach(() => {
  for (const u of undo) u();
});

async function op(kind: string, instance: string, orgId = kit.org.id) {
  const started = await startOperation(kit.ctx, {
    kind,
    org: { orgId, mode: 'live' },
    actor: { type: 'user', id: 'u1' },
    subject: { k: instance },
  });
  await setWorkflowInstance(kit.env.DB, started.id, 1, instance);
  return started.id;
}
const statusOf = async (id: string) => (await rowById(kit.env.DB, id))?.status;
const codeOf = async (id: string) => (await rowById(kit.env.DB, id))?.error_code;

describe('terminating an org suspension', () => {
  it('stops the active operations of the org and fails their rows with ORG_SUSPENDED', async () => {
    const id = await op(ORG_KIND.kind, 'inst-a');
    await terminateOrgWorkflows(kit.ctx, kit.org.id);
    expect(terminate).toHaveBeenCalledExactlyOnceWith('inst-a');
    expect(await statusOf(id)).toBe('failed');
    expect(await codeOf(id)).toBe('ORG_SUSPENDED');
  });

  it('skips the org lifecycle, a cleanup kind and the operations of other orgs', async () => {
    const life = await op(lifecycle.kind, 'inst-life');
    const keep = await op(keeper.kind, 'inst-keep');
    const other = await op(ORG_KIND.kind, 'inst-other', (await makeOrg(kit.fx)).id);
    await terminateOrgWorkflows(kit.ctx, kit.org.id);
    expect(terminate).not.toHaveBeenCalled();
    for (const id of [life, keep, other]) expect(await statusOf(id)).not.toBe('failed');
  });

  it('does not throw when a terminate fails, and leaves that row running', async () => {
    const bad = await op(ORG_KIND.kind, 'inst-bad');
    const good = await op(ORG_KIND.kind, 'inst-good');
    terminate.mockImplementation(async (id) => {
      if (id === 'inst-bad') throw new Error('platform error');
    });
    await expect(terminateOrgWorkflows(kit.ctx, kit.org.id)).resolves.toBeUndefined();
    expect(await statusOf(bad)).not.toBe('failed');
    expect(await statusOf(good)).toBe('failed');
  });

  it('fails the row of an instance that is already gone', async () => {
    const id = await op(ORG_KIND.kind, 'inst-gone');
    terminate.mockRejectedValue(new Error('instance.not_found'));
    await terminateOrgWorkflows(kit.ctx, kit.org.id);
    expect(await codeOf(id)).toBe('ORG_SUSPENDED');
  });

  it('pages past 100 operations', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 101; i++) ids.push(await op(ORG_KIND.kind, `inst-${i}`));
    await terminateOrgWorkflows(kit.ctx, kit.org.id);
    expect(terminate).toHaveBeenCalledTimes(101);
    expect(await statusOf(ids[100] as string)).toBe('failed');
  });
});
