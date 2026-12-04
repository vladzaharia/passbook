import { describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { progressOf } from '../operations/progress.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { makeTenantTestApiKey } from '../passes/repo-tenant-test-fixtures.ts';
import { pdfKit } from './pdf-test-fixtures.ts';

type Started = { jobId: string; operationId: string | null };

async function setup() {
  const k = await pdfKit();
  const { kit } = k;
  const keyOf = async () =>
    (
      await makeTenantTestApiKey(kit.fx, {
        orgId: kit.org.id,
        scopes: ['passes:write', 'passes:read'],
      })
    ).headers;
  const operator = async () => {
    const user = await makeUser(kit.fx);
    await grantKitMembership(kit as never, kit.org.id, user.id, ['pass_operator']);
    const session = await makeSession(kit.fx, { userId: user.id });
    return { ...session.headers, origin: 'https://wallet.test' };
  };
  const start = async (headers: Record<string, string>) => {
    const pass = await k.printPass();
    const res = await k.api(
      'POST',
      '/passes/bulk-print',
      { ids: [pass.id], orgId: kit.org.id },
      headers,
    );
    expect(res.status).toBe(202);
    return (await res.json()) as Started;
  };
  const failed = async (operationId: string) =>
    progressOf(jobCtxOf(kit), operationId, 1).fail(new Error('boom'));
  return { ...k, keyOf, operator, start, failed };
}

describe('a bulk print job is private to who started it', () => {
  it('is 404 for another non-admin user, on the status and the PDF', async () => {
    const { kit, api, operator, start } = await setup();
    const mine = await operator();
    const other = await operator();
    const { jobId } = await start(mine);
    const base = `/passes/bulk-print/${jobId}`;
    expect((await api('GET', `${base}?orgId=${kit.org.id}`, undefined, mine)).status).toBe(200);
    expect((await api('GET', `${base}?orgId=${kit.org.id}`, undefined, other)).status).toBe(404);
    expect((await api('GET', `${base}/pdf?orgId=${kit.org.id}`, undefined, other)).status).toBe(
      404,
    );
  });

  it('lets a key retry its own job, and refuses another key of the org', async () => {
    const { api, keyOf, start, failed } = await setup();
    const own = await keyOf();
    const otherKey = await keyOf();
    const { operationId } = await start(own);
    expect(operationId).not.toBeNull();
    await failed(operationId as string);
    const refused = await api('POST', `/operations/${operationId}/retry`, {}, otherKey);
    expect(refused.status).toBe(403);
    const retried = await api('POST', `/operations/${operationId}/retry`, {}, own);
    expect(retried.status, await retried.clone().text()).toBe(200);
  });

  it('lets an org admin retry a job another principal started', async () => {
    const { api, keyOf, start, failed } = await setup();
    const { operationId } = await start(await keyOf());
    await failed(operationId as string);
    const retried = await api('POST', `/operations/${operationId}/retry`, {});
    expect(retried.status, await retried.clone().text()).toBe(200);
  });
});
