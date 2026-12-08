import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeScanner, makeUser } from '../../../../test/helpers/index.ts';
import {
  galleryIds,
  type ScreenGallery,
  type ScreenKind,
  ScreenPreviewSchema,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { run } from '../../platform/db.ts';
import { credentialKeysFixture } from './credential-keys-test-fixtures.ts';
import type { ScreenSettingsHandler } from './settings-view-port.ts';
import { grantScanMembership } from './test-kit.ts';

const handlers = vi.hoisted(() => ({}) as Partial<Record<string, unknown>>);
vi.mock('./settings-view-handlers.ts', () => ({ SCREEN_SETTINGS_HANDLERS: handlers }));

const reads: { orgId: string; level: string; actorOrg: string }[] = [];

/** A test-only handler: an empty sheet at the asked level, and every id of the gallery once. */
const fakeHandler = (kind: ScreenKind, broken = false): ScreenSettingsHandler => ({
  kind,
  view: async (_ctx, actor, query) => {
    reads.push({ orgId: query.orgId, level: query.level, actorOrg: actor.orgId });
    return { kind, level: query.level, revision: broken ? -1 : 2, presets: [], groups: [] };
  },
  presets: (gallery: ScreenGallery) => ({
    kind,
    gallery,
    items: (galleryIds(kind, gallery) ?? []).map((id) => ({
      id,
      kind,
      gallery,
      replaces: [],
      semantics: 'live' as const,
    })),
  }),
});

const keys = credentialKeysFixture();
const fixture = keys.fixture;
const get = (path: string, headers?: Record<string, string>) =>
  fixture.call('GET', path, undefined, headers);
/** Through the app with the real key store. */
const getByKey = (path: string, headers: Record<string, string>) => keys.send('GET', path, headers);

describe('GET /screen-settings and /screen-presets', () => {
  beforeAll(keys.setup);
  beforeEach(() => {
    for (const key of Object.keys(handlers)) delete handlers[key];
    handlers.scanner = fakeHandler('scanner');
    handlers.operator = fakeHandler('operator', true);
    reads.length = 0;
  });

  it('dispatches each level to the kind handler, with the org proven', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Doors');
    const device = await fixture.device(session.id, 'North');
    const deviceId = device.id;
    const paths = [
      `kind=scanner&level=org&orgId=${kit.org.id}`,
      `kind=scanner&level=session&sessionId=${session.id}`,
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${deviceId}`,
      `kind=scanner&level=setup&deviceId=${deviceId}`,
    ];
    for (const query of paths) {
      const res = await get(`/screen-settings?${query}`);
      expect(res.status, query).toBe(200);
      SettingsViewSchema.parse(await res.json());
    }
    expect(reads.map((r) => r.level)).toEqual(['org', 'session', 'device', 'setup']);
    for (const read of reads)
      expect(read).toMatchObject({ orgId: kit.org.id, actorOrg: kit.org.id });
  });

  it('reads the org of an org-bound key without naming it', async () => {
    const key = await keys.key(['scan-setup:read']);
    expect((await getByKey('/screen-settings?kind=scanner&level=org', key.headers)).status).toBe(
      200,
    );
    await expectProblem(await get('/screen-settings?kind=scanner&level=org'), 422, 'VALIDATION');
  });

  it('refuses a kind with no handler as SCREEN_KIND_NOT_SERVED (409)', async () => {
    const { kit } = fixture;
    await expectProblem(
      await get(`/screen-settings?kind=customer&level=org&orgId=${kit.org.id}`),
      409,
      'SCREEN_KIND_NOT_SERVED',
    );
    await expectProblem(
      await get('/screen-presets?kind=kiosk&gallery=look'),
      409,
      'SCREEN_KIND_NOT_SERVED',
    );
  });

  it('refuses a handler result the C1 schema refuses as SCREEN_VIEW_INVALID', async () => {
    const { kit } = fixture;
    await expectProblem(
      await get(`/screen-settings?kind=operator&level=org&orgId=${kit.org.id}`),
      500,
      'SCREEN_VIEW_INVALID',
    );
    handlers.scanner = { ...fakeHandler('scanner'), presets: () => ({ kind: 'scanner' }) };
    await expectProblem(
      await get('/screen-presets?kind=scanner&gallery=look'),
      500,
      'SCREEN_VIEW_INVALID',
    );
    handlers.scanner = {
      ...fakeHandler('scanner'),
      view: async () => ({ kind: 'operator', level: 'org', revision: 0, presets: [], groups: [] }),
    };
    await expectProblem(
      await get(`/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`),
      500,
      'SCREEN_VIEW_INVALID',
    );
  });

  it('POST /screen-preview dispatches to the handler preview, 409 when it has none', async () => {
    const { kit } = fixture;
    const body = {
      scope: { orgId: kit.org.id, timeZone: 'America/Los_Angeles' },
      kind: 'scanner',
      at: { level: 'org' },
      draft: { groups: {} },
      sample: { state: 'ok' },
    };
    await expectProblem(
      await fixture.call('POST', '/screen-preview', body),
      409,
      'SCREEN_KIND_NOT_SERVED',
    );
    handlers.scanner = {
      ...fakeHandler('scanner'),
      preview: () => ({ kind: 'scanner', view: null, marks: [], resolution: null }),
    };
    const res = await fixture.call('POST', '/screen-preview', body);
    expect(res.status).toBe(200);
    expect(ScreenPreviewSchema.parse(await res.json()).kind).toBe('scanner');
    handlers.scanner = {
      ...fakeHandler('scanner'),
      preview: () => ({ kind: 'operator', view: null, marks: [], resolution: null }),
    };
    await expectProblem(
      await fixture.call('POST', '/screen-preview', body),
      500,
      'SCREEN_VIEW_INVALID',
    );
  });

  it('serves a gallery and refuses one the kind lacks', async () => {
    const res = await get('/screen-presets?kind=scanner&gallery=arrangement');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ kind: 'scanner', gallery: 'arrangement' });
    await expectProblem(
      await get('/screen-presets?kind=scanner&gallery=verdict_style'),
      422,
      'VALIDATION',
    );
  });

  it('hides another org’s session and device, and forbids a non-member', async () => {
    const { kit, fake } = fixture;
    const session = await fixture.parent('Hall');
    const other = await makeOrg(kit.fx);
    await expectProblem(
      await get(
        `/screen-settings?kind=scanner&level=session&sessionId=${session.id}&orgId=${other.id}`,
      ),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
    const otherKey = (await keys.key(['scan-setup:read'], { orgId: other.id })).headers;
    expect(
      (
        await getByKey(
          `/screen-settings?kind=scanner&level=session&sessionId=${session.id}`,
          otherKey,
        )
      ).status,
    ).toBe(404);
    expect(
      (await getByKey(`/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`, otherKey))
        .status,
    ).toBe(403);
    const outsider = await makeUser(kit.fx);
    const headers = fake.session({ userId: outsider.id, roles: ['user'] });
    await expectProblem(
      await get(`/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`, headers),
      403,
      'FORBIDDEN',
    );
    const member = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, member.id, ['read_only']);
    const memberHeaders = fake.session({ userId: member.id, roles: ['user'] });
    expect(
      (await get(`/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`, memberHeaders))
        .status,
    ).toBe(200);
    expect(reads.every((r) => r.orgId === kit.org.id)).toBe(true);
  });

  it('refuses a device outside the named session', async () => {
    const a = await fixture.parent('A');
    const b = await fixture.parent('B');
    const device = await fixture.device(b.id, 'East');
    await expectProblem(
      await get(
        `/screen-settings?kind=scanner&level=device&sessionId=${a.id}&deviceId=${device.id}`,
      ),
      404,
      'SCANNING_DEVICE_NOT_FOUND',
    );
  });

  it('hides another org’s, the other mode’s, a revoked or another kind’s device', async () => {
    const { kit, fake } = fixture;
    const session = await fixture.parent('Gate');
    const own = await fixture.device(session.id, 'Own');
    const screen = await fixture.device(session.id, 'Screen', 'customer');
    const other = await makeOrg(kit.fx);
    const foreign = await makeScanner(kit.fx, { orgId: other.id });
    const testMode = await makeScanner(kit.fx, { orgId: kit.org.id, mode: 'test' });
    const member = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, member.id, ['read_only']);
    const asMember = fake.session({ userId: member.id, roles: ['user'] });
    const key = (await keys.key(['scan-setup:read'])).headers;
    const setup = (id: string) => `/screen-settings?kind=scanner&level=setup&deviceId=${id}`;
    const device = (id: string) =>
      `/screen-settings?kind=scanner&level=device&sessionId=${session.id}&deviceId=${id}`;
    for (const id of [foreign.id, testMode.id, screen.id]) {
      await expectProblem(await get(setup(id), asMember), 404, 'SCANNER_NOT_FOUND');
      expect((await getByKey(setup(id), key)).status, id).toBe(404);
    }
    expect((await get(setup(own.id), asMember)).status).toBe(200);
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      own.id,
    ]);
    for (const id of [foreign.id, testMode.id, screen.id, own.id])
      await expectProblem(await get(device(id), asMember), 404, 'SCANNING_DEVICE_NOT_FOUND');
  });

  it('lets a handler decide which devices it serves, falling back to the role', async () => {
    const { kit, fake } = fixture;
    const screen = await makeScanner(kit.fx, { orgId: kit.org.id, deviceRole: 'customer' });
    const asAdmin = fake.admin();
    const at = (kind: string) => `/screen-settings?kind=${kind}&level=setup&deviceId=${screen.id}`;
    const seen: string[] = [];
    handlers.scanner = {
      ...fakeHandler('scanner'),
      serves: (device: { deviceRole: string }) => {
        seen.push(device.deviceRole);
        return true;
      },
    };
    expect((await get(at('scanner'), asAdmin)).status).toBe(200);
    expect(seen).toEqual(['customer']);
    handlers.scanner = { ...fakeHandler('scanner'), serves: () => false };
    await expectProblem(await get(at('scanner'), asAdmin), 404, 'SCANNER_NOT_FOUND');
    handlers.scanner = fakeHandler('scanner');
    await expectProblem(await get(at('scanner'), asAdmin), 404, 'SCANNER_NOT_FOUND');
  });

  it('never lets a serve-everything handler reach a revoked, foreign or other-mode device', async () => {
    const { kit, fake } = fixture;
    const session = await fixture.parent('ServesAll');
    const own = await makeScanner(kit.fx, { orgId: kit.org.id });
    const foreign = await makeScanner(kit.fx, { orgId: (await makeOrg(kit.fx)).id });
    const testMode = await makeScanner(kit.fx, { orgId: kit.org.id, mode: 'test' });
    handlers.scanner = { ...fakeHandler('scanner'), serves: () => true };
    const asAdmin = fake.admin();
    const at = (id: string) => `/screen-settings?kind=scanner&level=setup&deviceId=${id}`;
    const inSession = (id: string) =>
      `/screen-settings?kind=scanner&level=device&sessionId=${session.id}&deviceId=${id}`;
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      own.id,
    ]);
    for (const id of [own.id, foreign.id, testMode.id]) {
      await expectProblem(await get(at(id), asAdmin), 404, 'SCANNER_NOT_FOUND');
      await expectProblem(await get(inSession(id), asAdmin), 404, 'SCANNING_DEVICE_NOT_FOUND');
    }
  });

  it('answers 404 when a handler serves check throws', async () => {
    const { kit, fake } = fixture;
    const screen = await makeScanner(kit.fx, { orgId: kit.org.id });
    handlers.scanner = {
      ...fakeHandler('scanner'),
      serves: () => {
        throw new Error('bad settings json');
      },
    };
    await expectProblem(
      await get(`/screen-settings?kind=scanner&level=setup&deviceId=${screen.id}`, fake.admin()),
      404,
      'SCANNER_NOT_FOUND',
    );
  });

  it('serves an org sign-on session in its own org only', async () => {
    const { kit, fake } = fixture;
    const user = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, user.id, ['read_only']);
    const sso = fake.orgSso({ scopeOrg: kit.org.id, userId: user.id });
    const own = await fixture.parent('Own');
    const other = await makeOrg(kit.fx);
    const scanner = await makeScanner(kit.fx, { orgId: other.id });
    const theirs = kit.fx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
       SELECT ?,org_id,mode,name,'active','{}',settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
      [theirs, scanner.id],
    );
    const at = (id: string) => `/screen-settings?kind=scanner&level=session&sessionId=${id}`;
    expect((await get(at(own.id), sso)).status).toBe(200);
    expect(
      (await get(`/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`, sso)).status,
    ).toBe(200);
    expect((await get(at(theirs), sso)).status).toBe(404);
    expect(
      (await get(`/screen-settings?kind=scanner&level=org&orgId=${other.id}`, sso)).status,
    ).toBe(404);
    expect((await get('/screen-presets?kind=scanner&gallery=look', sso)).status).toBe(200);
  });

  it('needs a signed-in caller or a key with the scope', async () => {
    const { kit } = fixture;
    const query = `/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`;
    expect((await get(query, {})).status).toBe(401);
    expect((await get('/screen-presets?kind=scanner&gallery=look', {})).status).toBe(401);
    const narrow = await keys.key(['scans:read']);
    expect((await getByKey(query, narrow.headers)).status).toBe(403);
  });

  it('keeps /kiosk-presets in its shape', async () => {
    const res = await get('/kiosk-presets');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[] };
    expect(Object.keys(body)).toEqual(['items']);
    expect(body.items).toHaveLength(9);
  });
});
