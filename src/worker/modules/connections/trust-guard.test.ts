import { beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createDemo, demoInput, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;

beforeEach(async () => {
  kit = await makeKit();
});

async function request(scopes: string[], method: string, path: string, body: unknown) {
  const key = await makeApiKey(kit, {
    orgId: kit.org.id,
    scopes,
    expiresAt: kit.clock.now() + 30 * 86_400_000,
  });
  const app = createApp({
    stores: { ...denyAllStores, apiKeys: createApiKeyStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  return app.request(
    path,
    {
      method,
      headers: { ...key.headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    kit.env,
  );
}

describe('a key that changes what a connection trusts', () => {
  it('needs connections:credentials to create with a config or mode, not for a name', async () => {
    const input = { ...demoInput(kit), name: 'trusting' };
    const denied = await request(['connections:write'], 'POST', '/api/v1/connections', input);
    await expectProblem(denied, 403, 'CONNECTION_CREDENTIAL_SCOPE_REQUIRED');
    const allowed = await request(
      ['connections:write', 'connections:credentials'],
      'POST',
      '/api/v1/connections',
      input,
    );
    expect(allowed.status).toBe(201);
  });

  it('edits a name with connections:write alone, and a secret or mode only with the credential scope', async () => {
    const made = await createDemo(kit);
    const path = `/api/v1/connections/${made.id}`;
    const rename = await request(['connections:write'], 'PATCH', path, { name: 'renamed' });
    expect(rename.status).toBe(200);
    for (const patch of [{ mode: 'poll' }, { config: { count: 2 } }, { overlapSeconds: 5 }])
      await expectProblem(
        await request(['connections:write'], 'PATCH', path, patch),
        403,
        'CONNECTION_CREDENTIAL_SCOPE_REQUIRED',
      );
    const ok = await request(['connections:write', 'connections:credentials'], 'PATCH', path, {
      config: { count: 2 },
    });
    expect(ok.status).toBe(200);
  });

  it('needs the credential scope for a new webhook secret', async () => {
    const made = await createDemo(kit);
    const path = `/api/v1/connections/${made.id}/webhook-secret`;
    await expectProblem(
      await request(['connections:write'], 'POST', path, {}),
      403,
      'CONNECTION_CREDENTIAL_SCOPE_REQUIRED',
    );
  });

  it('needs the credential scope to disconnect a vendor', async () => {
    const made = await createDemo(kit);
    const path = `/api/v1/connections/${made.id}/oauth/revoke`;
    await expectProblem(
      await request(['connections:write'], 'POST', path, {}),
      403,
      'CONNECTION_CREDENTIAL_SCOPE_REQUIRED',
    );
    const allowed = await request(
      ['connections:write', 'connections:credentials'],
      'POST',
      path,
      {},
    );
    // Past the guard: the demo connector has no OAuth, so the handler refuses on its own terms.
    expect(allowed.status).not.toBe(403);
  });
});
