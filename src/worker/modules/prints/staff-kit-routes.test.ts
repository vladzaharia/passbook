import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { setupAppAuth } from '../../platform/app-session-test-fixtures.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { grantScanMembership } from '../scan/test-kit.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const request = {
  pieces: ['door_guide'],
  stations: { door: 1 },
  cards: {},
  setup: {
    roles: ['scanner'],
    preset: 'gym',
    modulesOn: [],
    modulesOff: [],
    houseRules: [],
    contacts: [],
    replacedRows: {},
    requirePractice: 'off',
  },
  paper: 'letter',
  cardStock: 'badge_insert',
  cover: 'panel',
  size: 'standard',
  motif: 'none',
};

describe('POST /scanning-sessions/{id}/staff-kit/door-guide', () => {
  it('renders the Door guide as a PDF', async () => {
    const session = await fixture.parent('Kit door');
    const res = await fixture.call(
      'POST',
      `/scanning-sessions/${session.id}/staff-kit/door-guide`,
      request,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });

  it('charges the org render budget before rendering', async () => {
    const session = await fixture.parent('Kit budget');
    const env = fixture.kit.env as unknown as Record<string, unknown>;
    const original = env.RL_TEMPLATE_UPLOAD;
    const keys: string[] = [];
    env.RL_TEMPLATE_UPLOAD = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: false };
      },
    };
    try {
      const res = await fixture.call(
        'POST',
        `/scanning-sessions/${session.id}/staff-kit/door-guide`,
        request,
      );
      expect(res.status).toBe(429);
      expect(keys).toEqual([`staff-kit:org:${fixture.kit.org.id}`]);
    } finally {
      env.RL_TEMPLATE_UPLOAD = original;
    }
  });
});

describe('pocket cards and Lobby card routes', () => {
  const cases = [
    ['pocket-cards', 'pocket_cards', ['scanner', 'desk', 'kiosk', 'manager']],
    ['lobby-card', 'kiosk_card', ['kiosk']],
  ] as const;

  it.each(cases)('renders %s as a PDF', async (path, piece, roles) => {
    const session = await fixture.parent(`Kit ${path}`);
    const body = { ...request, pieces: [piece], setup: { ...request.setup, roles } };
    const res = await fixture.call(
      'POST',
      `/scanning-sessions/${session.id}/staff-kit/${path}`,
      body,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });

  it.each(cases)('refuses %s when the piece is not in the request', async (path) => {
    const session = await fixture.parent(`Kit missing ${path}`);
    const res = await fixture.call('POST', `/scanning-sessions/${session.id}/staff-kit/${path}`, {
      ...request,
      pieces: ['door_guide'],
    });
    expect(res.status).toBe(422);
  });
});

describe('door guide refusals', () => {
  const path = (id: string) => `/scanning-sessions/${id}/staff-kit/door-guide`;
  const codeOf = async (res: Response) =>
    ((await res.json().catch(() => ({}))) as { code?: string }).code;

  it("refuses an admin of another org the session's guide", async () => {
    const session = await fixture.parent('Kit foreign');
    const other = await makeOrg(fixture.kit.fx);
    const user = await makeUser(fixture.kit.fx);
    await grantScanMembership(fixture.kit.fx, other.id, user.id, ['org_admin']);
    const res = await fixture.call(
      'POST',
      path(session.id),
      request,
      fixture.fake.session({ userId: user.id, roles: ['user'] }),
    );
    expect([403, 404]).toContain(res.status);
    expect(res.headers.get('content-type')).not.toBe('application/pdf');
  });

  it('refuses an API key', async () => {
    const session = await fixture.parent('Kit key');
    const res = await fixture.call(
      'POST',
      path(session.id),
      request,
      fixture.fake.apiKey({ orgId: fixture.kit.org.id, scopes: ['scans:read'] }),
    );
    expect(res.status).toBe(401);
  });

  it('refuses an app session with APP_SESSION_SCOPE', async () => {
    const kit = await setupKit();
    const auth = await setupAppAuth(kit);
    const res = await auth.callJson(
      'POST',
      `/api/v1${path('00000000-0000-7000-8000-000000000001')}`,
      await auth.session('app'),
      request,
    );
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('APP_SESSION_SCOPE');
  });
});
