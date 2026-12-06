import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import { sessionFixture } from '../../lib/test-utils.tsx';
import {
  joinStaff,
  staffAutoStartSuppressed,
  staffJoinMessage,
  staffOrgs,
  suppressStaffAutoStart,
} from './staff-join.ts';

const fail = (status: number, code: string) => new ApiError({ status, code, detail: 'x' });

describe('staffJoinMessage', () => {
  it.each([
    [404, 'SCAN_STAFF_LINK_NONE', /No access to this event/],
    [403, 'STAFF_SIGN_IN_OIDC', /Polaris ID/],
    [403, 'IDP_SIGN_IN_REQUIRED', /Polaris ID/],
    [409, 'SCANNING_SESSION_PAUSED', /paused/],
    [409, 'SCAN_STAFF_SIGN_IN_OFF', /pairing code/],
    [409, 'SCAN_STAFF_DEVICE_EXISTS', /another device/],
    [429, 'RATE_LIMITED', /Too many/],
  ])('maps %s %s to one sentence', (status, code, text) => {
    const message = staffJoinMessage(fail(status, code));
    expect(message).toMatch(text);
    expect(message.split(/[.!?] /).length).toBeLessThanOrEqual(2);
  });

  it('falls back to the shared message', () => {
    expect(staffJoinMessage(fail(500, 'server_error'))).not.toMatch(/SCAN_/);
  });
});

describe('staffOrgs', () => {
  it('drops organizations with no open event', () => {
    const o = { orgId: 'a', orgName: 'A', staffId: 's', sessions: [] };
    expect(staffOrgs({ orgs: [o] })).toEqual([]);
  });
});

describe('joinStaff', () => {
  it('shows the signed-out sentence when the sign-in ended', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(sessionFixture('anon')), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    const error = await joinStaff('s1').catch((e: unknown) => e);
    expect(staffJoinMessage(error)).toBe('Sign in with Polaris ID again.');
    vi.unstubAllGlobals();
  });

  it('posts the session id and device key with the csrf token', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify(
            String(url).endsWith('/session')
              ? {
                  authenticated: true,
                  user: { id: 'u', name: null, primaryEmail: null },
                  roles: [],
                  csrfToken: 'tok',
                  amr: 'oidc',
                  expiresAt: 1,
                }
              : {},
          ),
          {
            status: String(url).endsWith('/session') ? 200 : 400,
            headers: { 'content-type': 'application/json' },
          },
        );
      }),
    );
    await expect(joinStaff('s1')).rejects.toBeDefined();
    const post = calls.find((c) => c.url.includes('join-staff'));
    expect(JSON.parse(String(post?.init?.body))).toMatchObject({
      sessionId: 's1',
      deviceKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(new Headers(post?.init?.headers).get('x-csrf-token')).toBe('tok');
    vi.unstubAllGlobals();
  });
});

describe('auto-start flag without storage', () => {
  it('logs a stable code and treats the flag as unset', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    suppressStaffAutoStart();
    expect(staffAutoStartSuppressed()).toBe(false);
    expect(log).toHaveBeenCalledWith('scan.staff.auto_start_storage_unavailable');
    spy.mockRestore();
    get.mockRestore();
    log.mockRestore();
  });
});
