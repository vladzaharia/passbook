import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fakeKioskServer } from './test-kit.ts';

describe('kiosk staff session answers', () => {
  it('parses the kiosk answer for sign in and sign out', async () => {
    const s = fakeKioskServer({
      'POST /scan/staff': () => ({ staff: { name: 'Sam', role: 'desk' }, expiresAt: 9 }),
      'DELETE /scan/staff': () => ({ staff: null, expiresAt: null }),
    });
    await expect(s.api.staffSignIn({ pin: '123456' })).resolves.toEqual({
      staff: { name: 'Sam', role: 'desk' },
      expiresAt: 9,
    });
    await expect(s.api.staffSignOut()).resolves.toEqual({ staff: null, expiresAt: null });
    expect(s.called('POST', '/scan/staff')[0]?.opts).toMatchObject({ retry: false });
  });

  it('refuses the full scan session shape', async () => {
    const s = fakeKioskServer({
      'POST /scan/staff': () => ({ staff: { id: 's1', name: 'Sam', role: 'desk' } }),
    });
    await expect(s.api.staffSignIn({ pin: '123456' })).rejects.toThrow();
  });

  it("throws when the client parses with a schema that is not the endpoint's", async () => {
    const s = fakeKioskServer({ 'POST /scan/staff': () => ({ staff: null, expiresAt: null }) });
    await expect(s.request('POST', '/staff', z.unknown(), {})).rejects.toThrow(/not the endpoint/);
  });
});
