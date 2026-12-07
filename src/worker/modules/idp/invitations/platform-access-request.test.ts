import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { run } from '../../../platform/db.ts';
import { createDetachedContext, type ServiceContext } from '../../../platform/service-context.ts';
import { platformAdmin, seed } from '../../access-requests/access-requests-test-fixtures.ts';
import { DAY, oneOf, type Rig, rig, teardown } from './invitations-test-fixtures.ts';

let r: Rig;
let ctx: ServiceContext;
let headers: Record<string, string>;
beforeEach(async () => {
  r = await rig();
  ctx = createDetachedContext(r.h.env, { clock: r.h.clock });
  headers = (await platformAdmin()).headers;
});
afterEach(teardown);

const call = (path: string, init: { method?: string; json?: object } = {}) =>
  r.h.call(`/api/v1/platform${path}`, { method: 'POST', headers, ...init });
const create = (email: string, accessRequestId: string) =>
  call('/invitations', { json: { email, groups: [], developer: true, accessRequestId } });
const stateOf = async (id: string) =>
  (
    (await (await r.h.call(`/api/v1/platform/access-requests/${id}`, { headers })).json()) as {
      state: string;
    }
  ).state;
const linked = async (invitationId: string) =>
  (
    await oneOf(r, 'SELECT access_request_id AS a FROM platform_invitations WHERE id = ?', [
      invitationId,
    ])
  )?.a;

describe('POST /platform/invitations with accessRequestId', () => {
  it('links the request, which then reads invited; a second create is refused', async () => {
    const email = r.addr('maya@lin.test');
    const id = await seed(ctx, email);
    const res = await create(email, id);
    expect(res.status).toBe(201);
    const inv = (await res.json()) as { id: string };
    expect(await linked(inv.id)).toBe(id);
    expect(await stateOf(id)).toBe('invited');
    await expectProblem(await create(email, id), 409, 'ACCESS_REQUEST_NOT_PENDING');
    expect(
      await oneOf(
        r,
        "SELECT 1 AS n FROM audit_log WHERE action = 'access_request.invite' AND target_id = ?",
        [id],
      ),
    ).toBeTruthy();
  });

  it('allows a new invitation after a revoke', async () => {
    const email = r.addr('rev@lin.test');
    const id = await seed(ctx, email);
    const inv = (await (await create(email, id)).json()) as { id: string };
    expect((await call(`/invitations/${inv.id}`, { method: 'DELETE' })).status).toBeLessThan(300);
    expect(await stateOf(id)).toBe('pending');
    expect((await create(email, id)).status).toBe(201);
    expect(await stateOf(id)).toBe('invited');
  });

  it('allows a new invitation after the old one expires', async () => {
    const email = r.addr('exp@lin.test');
    const id = await seed(ctx, email);
    expect((await create(email, id)).status).toBe(201);
    r.h.clock.advance(9 * DAY);
    headers = (await platformAdmin()).headers;
    expect(await stateOf(id)).toBe('pending');
    expect((await create(email, id)).status).toBe(201);
  });

  it('keeps the id on a resend', async () => {
    const email = r.addr('resend@lin.test');
    const id = await seed(ctx, email);
    const inv = (await (await create(email, id)).json()) as { id: string };
    const res = await call(`/invitations/${inv.id}/resend`);
    expect(res.status).toBeLessThan(300);
    const next = (await res.json()) as { id: string };
    expect(next.id).not.toBe(inv.id);
    expect(await linked(next.id)).toBe(id);
    expect(await stateOf(id)).toBe('invited');
  });

  it('refuses a declined request and a deleted one', async () => {
    const declined = await seed(ctx, r.addr('no@lin.test'));
    expect((await call(`/access-requests/${declined}/decline`, { json: {} })).status).toBe(200);
    await expectProblem(
      await create(r.addr('no@lin.test'), declined),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
    const gone = await seed(ctx, r.addr('gone@lin.test'));
    await run(r.h.env.DB, 'DELETE FROM access_requests WHERE id = ?', [gone]);
    await expectProblem(
      await create(r.addr('gone@lin.test'), gone),
      409,
      'ACCESS_REQUEST_NOT_PENDING',
    );
  });
});
