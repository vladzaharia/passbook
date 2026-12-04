import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissStepUp, stepUpState } from '../../lib/step-up.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { createScanApi } from './scan-api.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const read = { code: 'PBR1G-SECRETREAD-123456', method: 'wedge' as const };
const scope = () => ({ orgId: 'o1', timeZone: 'UTC', setupId: 's1' });

function setup(
  respond: (url: string, init: RequestInit) => Response,
  refresh = vi.fn(async () => {}),
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const api = createScanApi({
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return respond(url, init);
    }) as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
    refreshConfig: refresh,
    scope,
  });
  return { api, calls, refresh };
}
const headers = (init: RequestInit) => init.headers as Record<string, string>;

describe('badge calls', () => {
  it('carry no admin scope header or body scope, and are never cached', async () => {
    const { api, calls } = setup(() => json(sessionFixture()));
    await api.badgeSignIn({ read });
    await api.staffStepUp({ pin: '4821' });
    for (const c of calls) {
      expect(Object.keys(headers(c.init)).filter((k) => k.startsWith('x-passbook'))).toEqual([]);
      expect(c.init.cache).toBe('no-store');
      expect(JSON.parse(c.init.body as string)).not.toHaveProperty('scope');
    }
  });

  it('other calls keep the admin scope headers', async () => {
    const { api, calls } = setup(() => json({}));
    await api.signOut().catch(() => undefined);
    expect(headers(calls[0]?.init as RequestInit)['x-passbook-scan-admin']).toBe('1');
    expect(calls[0]?.init.cache).toBeUndefined();
  });

  it('a 409 SCAN_STAFF_CHANGED drops the sign-in and is never replayed', async () => {
    const { api, calls, refresh } = setup((url) =>
      url.endsWith('/staff/badge')
        ? json({ code: 'SCAN_STAFF_CHANGED', title: 'x' }, 409)
        : json({}),
    );
    await expect(api.badgeSignIn({ read })).rejects.toMatchObject({ code: 'SCAN_STAFF_CHANGED' });
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'POST /api/v1/scan/staff/badge',
      'DELETE /api/v1/scan/staff',
    ]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(calls.slice(1))).not.toContain('SECRETREAD');
  });

  it('a 409 SCANNING_SESSION_CLOSED reloads the session and is never replayed', async () => {
    const { api, calls, refresh } = setup(() =>
      json({ code: 'SCANNING_SESSION_CLOSED', title: 'x' }, 409),
    );
    await expect(api.badgeSignIn({ read })).rejects.toMatchObject({
      code: 'SCANNING_SESSION_CLOSED',
    });
    expect(calls).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a 409 SCAN_CONFIG_CHANGED neither reloads nor replays', async () => {
    const { api, calls, refresh } = setup(() =>
      json({ code: 'SCAN_CONFIG_CHANGED', title: 'x' }, 409),
    );
    await expect(api.badgeSignIn({ read })).rejects.toMatchObject({ code: 'SCAN_CONFIG_CHANGED' });
    expect(calls).toHaveLength(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('badge calls: platform step-up', () => {
  afterEach(dismissStepUp);

  it('STEP_UP_REQUIRED on an override opens the sheet and is never replayed', async () => {
    const { api, calls } = setup(() =>
      json({ code: 'STEP_UP_REQUIRED', signInUrl: '/auth/oidc/start?prompt=login&max_age=0' }, 403),
    );
    await expect(api.overrideStart({ read } as never)).rejects.toMatchObject({
      code: 'STEP_UP_REQUIRED',
    });
    expect(calls).toHaveLength(1);
    expect(stepUpState().phase).toBe('asked');
    expect(stepUpState().retry).toBeUndefined();
  });
});
