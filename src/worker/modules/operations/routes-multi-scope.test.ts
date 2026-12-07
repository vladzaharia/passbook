import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OperationDto } from '../../../shared/contracts/operations.ts';
import { defineOperationKind } from '../../../shared/operations/define.ts';
import { createApp } from '../../app.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { keyHeaders, registerTestKinds } from './operations-test-fixtures.ts';
import { registerOperationKind } from './registry.ts';
import { startOperation } from './start.ts';

const ORIGIN = 'https://wallet.test';
/** Reads as `integrations:read`, writes as `integrations:manage`: a different capability than the route gate's. */
const INTEGRATION_KIND = defineOperationKind({
  kind: 'test.integration',
  audience: 'org',
  read: 'integrations:read',
  write: 'integrations:manage',
  cancel: 'between-steps',
  stallMs: 120_000,
  title: 'Test sync',
  doneTitle: 'Test sync done',
  failTitle: 'Could not sync',
  steps: [{ key: 'a', label: 'First', active: 'Doing the first' }],
  retry: false,
  stepUp: false,
});

let kit: Kit;
let app: ReturnType<typeof createApp>;
const undo: (() => void)[] = [];

beforeEach(async () => {
  kit = await setupKit();
  const auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  undo.push(registerTestKinds());
  undo.push(registerOperationKind(INTEGRATION_KIND, { authorizeRetry: async () => {} }));
});
afterEach(() => {
  for (const u of undo.splice(0)) u();
});

const call = (path: string, headers: Record<string, string>, method = 'GET') =>
  app.request(`${ORIGIN}/api/v1/operations${path}`, { method, headers }, kit.env);

const start = () =>
  startOperation(kit.ctx, {
    kind: INTEGRATION_KIND.kind,
    org: { orgId: kit.org.id, mode: 'live' },
    actor: { type: 'user', id: 'someone' },
    subject: { k: kit.ctx.ids.id() },
  });

describe('a key that holds several tenant scopes', () => {
  it('reads and lists a kind through the scope that reaches it, not the first scope held', async () => {
    const op = await start();
    const headers = await keyHeaders(kit, ['passes:read', 'connections:read']);
    expect((await call(`/${op.id}`, headers)).status).toBe(200);
    const list = (await (await call(`?orgId=${kit.org.id}`, headers)).json()) as {
      items: OperationDto[];
    };
    expect(list.items.map((i) => i.id)).toContain(op.id);
  });

  it('stops a kind through the write scope that reaches it', async () => {
    const op = await start();
    const headers = await keyHeaders(kit, [
      'passes:read',
      'passes:write',
      'connections:read',
      'connections:write',
    ]);
    expect((await call(`/${op.id}/cancel`, headers, 'POST')).status).toBe(200);
  });

  it('still refuses a key whose scopes reach no capability the kind needs', async () => {
    const op = await start();
    const headers = await keyHeaders(kit, ['passes:read', 'templates:read']);
    expect((await call(`/${op.id}`, headers)).status).toBe(404);
  });
});

describe('a key holding a narrow scope', () => {
  it('does not read operations of passes:read kinds through data-requests:read or nfc:read', async () => {
    const op = await start();
    for (const scope of ['data-requests:read', 'nfc:read']) {
      const headers = await keyHeaders(kit, [scope]);
      expect((await call(`/${op.id}`, headers)).status, scope).toBe(403);
    }
  });
});
