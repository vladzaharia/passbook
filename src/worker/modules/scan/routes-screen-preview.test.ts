import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeScanner, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { credentialKeysFixture } from './credential-keys-test-fixtures.ts';
import { grantScanMembership } from './test-kit.ts';

const handlers = vi.hoisted(() => ({}) as Partial<Record<string, unknown>>);
vi.mock('./settings-view-handlers.ts', () => ({ SCREEN_SETTINGS_HANDLERS: handlers }));

const keys = credentialKeysFixture();
const fixture = keys.fixture;

describe('POST /screen-preview authority', () => {
  beforeAll(keys.setup);
  beforeEach(() => {
    for (const key of Object.keys(handlers)) delete handlers[key];
    handlers.scanner = {
      kind: 'scanner',
      view: async (_c: unknown, _a: unknown, q: { level: string }) => ({
        kind: 'scanner',
        level: q.level,
        revision: 1,
        presets: [],
        groups: [],
      }),
      presets: () => ({ items: [] }),
      preview: () => ({ kind: 'scanner', view: null, marks: [], resolution: null }),
    };
  });

  const body = (orgId: string, at: Record<string, string>) => ({
    scope: { orgId, timeZone: 'America/Los_Angeles' },
    kind: 'scanner',
    at,
    draft: { groups: {} },
    sample: { state: 'ok' },
  });

  it('refuses a caller who may not manage the session, and another org', async () => {
    const { kit, fake } = fixture;
    const outsider = await makeUser(kit.fx);
    await expectProblem(
      await fixture.call(
        'POST',
        '/screen-preview',
        body(kit.org.id, { level: 'org' }),
        fake.session({ userId: outsider.id, roles: ['user'] }),
      ),
      403,
      'FORBIDDEN',
    );
    const other = await makeOrg(kit.fx);
    const otherKey = (await keys.key(['scan-setup:read'], { orgId: other.id })).headers;
    expect(
      (await keys.send('POST', '/screen-preview', otherKey, body(kit.org.id, { level: 'org' })))
        .status,
    ).toBe(403);
    const narrow = (await keys.key(['scans:read'])).headers;
    expect(
      (await keys.send('POST', '/screen-preview', narrow, body(kit.org.id, { level: 'org' })))
        .status,
    ).toBe(403);
    const member = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, member.id, ['read_only']);
    const res = await fixture.call(
      'POST',
      '/screen-preview',
      body(kit.org.id, { level: 'org' }),
      fake.session({ userId: member.id, roles: ['user'] }),
    );
    expect(res.status).toBe(200);
  });

  it('hides another org’s session and device', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Hall');
    const other = await makeOrg(kit.fx);
    const foreign = await makeScanner(kit.fx, { orgId: other.id });
    await expectProblem(
      await fixture.call(
        'POST',
        '/screen-preview',
        body(other.id, { level: 'session', sessionId: session.id }),
      ),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
    await expectProblem(
      await fixture.call(
        'POST',
        '/screen-preview',
        body(kit.org.id, { level: 'setup', deviceId: foreign.id }),
      ),
      404,
      'SCANNER_NOT_FOUND',
    );
  });

  it('refuses a revoked device', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Gate');
    const own = await fixture.device(session.id, 'Own');
    const at = { level: 'device', sessionId: session.id, deviceId: own.id };
    expect((await fixture.call('POST', '/screen-preview', body(kit.org.id, at))).status).toBe(200);
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      own.id,
    ]);
    await expectProblem(
      await fixture.call('POST', '/screen-preview', body(kit.org.id, at)),
      404,
      'SCANNING_DEVICE_NOT_FOUND',
    );
  });

  it('refuses an unknown top-level key and another kind’s state', async () => {
    const { kit } = fixture;
    const ok = body(kit.org.id, { level: 'org' });
    expect((await fixture.call('POST', '/screen-preview', { ...ok, extra: 1 })).status).toBe(422);
    expect(
      (await fixture.call('POST', '/screen-preview', { ...ok, sample: { state: 'idle' } })).status,
    ).toBe(422);
  });
});
