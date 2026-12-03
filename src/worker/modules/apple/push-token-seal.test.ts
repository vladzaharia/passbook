import { describe, expect, it } from 'vitest';
import { makeKit } from '../connections/test-kit.ts';
import { openPushToken, sealPushToken } from './push-token-seal.ts';

describe('push token seal', () => {
  it('round-trips, hides the token and binds it to the device', async () => {
    const kit = await makeKit();
    const token = 'ab'.repeat(32);
    const s = await sealPushToken(kit.env, 'dev1', 'id1', token);
    expect(s.mac).not.toContain(token);
    expect(s.sealed).not.toContain(token);
    expect(await openPushToken(kit.env, 'dev1', 'id1', s.mac, s.sealed)).toBe(token);
    await expect(openPushToken(kit.env, 'dev2', 'id1', s.mac, s.sealed)).rejects.toThrow();
    expect(await openPushToken(kit.env, 'dev1', 'id1', 'legacy', null)).toBe('legacy');
    expect((await sealPushToken(kit.env, 'dev9', 'id1', token)).mac).toBe(s.mac);
  });
});
