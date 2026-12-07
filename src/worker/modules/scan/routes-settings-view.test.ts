import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import {
  galleryIds,
  type ScreenGallery,
  type ScreenKind,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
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

  it('refuses a handler result the C1 schema refuses as SCREEN_SETTINGS_INVALID', async () => {
    const { kit } = fixture;
    await expectProblem(
      await get(`/screen-settings?kind=operator&level=org&orgId=${kit.org.id}`),
      500,
      'SCREEN_SETTINGS_INVALID',
    );
    handlers.scanner = { ...fakeHandler('scanner'), presets: () => ({ kind: 'scanner' }) };
    await expectProblem(
      await get('/screen-presets?kind=scanner&gallery=look'),
      500,
      'SCREEN_SETTINGS_INVALID',
    );
    handlers.scanner = {
      ...fakeHandler('scanner'),
      view: async () => ({ kind: 'operator', level: 'org', revision: 0, presets: [], groups: [] }),
    };
    await expectProblem(
      await get(`/screen-settings?kind=scanner&level=org&orgId=${kit.org.id}`),
      500,
      'SCREEN_SETTINGS_INVALID',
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
