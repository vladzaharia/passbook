import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { kit } from './act-test-fixtures.ts';
import type { ScanActor } from './guard.ts';
import { responderOf } from './help-claim.ts';
import {
  body,
  claim,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { codeOf, grantScanMembership, key } from './test-kit.ts';

beforeAll(async () => {
  await setupActionFixture();
  await makeUser(kit.fx, { id: 'operator-1' });
  await grantScanMembership(kit.fx, kit.org.id, 'operator-1', ['pass_operator']);
});

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;

/** A manager-only approval request, an answering device, and two console sessions. */
async function managerRequest() {
  const t = await kit.scanTemplate('Console approvals', { actions: [SET] });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const answerer = await s.device('scan');
  await s.bind(answerer, 'manager');
  const act = {
    idempotencyKey: key(),
    input: codeOf(pass),
    clientTs: kit.clock.now(),
    actionId: 'tier',
    value: 'Gold',
  };
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, { kind: 'approval', topic: 'act', act }),
  );
  return { s, answerer, request };
}

const state = (id: string) =>
  first<{ state: string; decided_by_user_id: string | null }>(
    kit.env.DB,
    'SELECT state, decided_by_user_id FROM scan_help_requests WHERE id = ?',
    [id],
  );

const device = (deviceRole: string) => ({ id: 'dev-1', deviceRole });
const fake = (o: Record<string, unknown>) => o as unknown as ScanActor;

describe('a console session never answers (§10.2)', () => {
  it.each([
    ['a full admin', 'manager'],
    ['a passes:operate user', 'desk'],
  ])('%s is refused, even on a managed staff device', (_n, role) => {
    const actor = fake({
      principal: 'admin',
      role,
      scanner: device('scan'),
      staff: null,
      actor: { id: 'u1' },
    });
    expect(() => responderOf(actor)).toThrow(/Only a staff device/);
  });

  it('an admin web session has no device and is refused', () => {
    const actor = fake({
      principal: 'admin',
      role: 'manager',
      scanner: null,
      staff: null,
      actor: { type: 'user', id: 'u1' },
      tenantAuthority: { kind: 'session' },
    });
    expect(() => responderOf(actor)).toThrow(/Only a staff device/);
  });

  it('an admin joined to a staff device answers as themselves, with their own role', () => {
    const actor = fake({
      principal: 'admin',
      role: 'desk',
      scanner: device('scan'),
      staff: null,
      actor: { type: 'user', id: 'u1' },
      tenantAuthority: { kind: 'session' },
    });
    expect(responderOf(actor)).toMatchObject({
      staffId: null,
      userId: 'u1',
      scannerId: 'dev-1',
      role: 'desk',
    });
  });

  it('an API key is refused, whatever the terminal holds', () => {
    const actor = fake({
      principal: 'scanner',
      apiKeyId: 'k1',
      role: 'manager',
      scanner: device('scan'),
      staff: { id: 's1' },
    });
    expect(() => responderOf(actor)).toThrow(/Only a staff device/);
  });

  it('answers with the signed-in person and their own role', () => {
    const actor = fake({
      principal: 'scanner',
      role: 'desk',
      scanner: device('scan'),
      staff: { id: 's1' },
    });
    expect(responderOf(actor)).toMatchObject({ staffId: 's1', userId: null, role: 'desk' });
  });

  it.each([
    ['a full admin', () => kit.admin()],
    ['a passes:operate user', () => kit.admin('operator-1')],
  ])('%s cannot approve or deny from the web', async (_n, who) => {
    const { request } = await managerRequest();
    for (const outcome of ['approved', 'denied'])
      expect(
        (
          await kit.post(who(), `/help/${request.id}/resolve`, {
            outcome,
            version: request.version,
            idempotencyKey: key(),
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
    expect(await state(request.id)).toMatchObject({ state: 'open', decided_by_user_id: null });
  });

  it('a manager on a staff device still approves, as itself', async () => {
    const { answerer, request } = await managerRequest();
    const done = await body<Req>(
      await resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(done.state).toBe('approved');
    expect(await claim(answerer.headers, request.id, done.version)).toBeTruthy();
  });
});
