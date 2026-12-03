import { describe, expect, it } from 'vitest';
import { makeKit } from '../connections/test-kit.ts';
import {
  openPushToken,
  PushTokenUnsealableError,
  pushTokenMac,
  sealPushToken,
} from './push-token-seal.ts';

describe('push token seal', () => {
  it('round-trips, hides the token and binds it to device, identity and pass', async () => {
    const kit = await makeKit();
    const token = 'ab'.repeat(32);
    const s = await sealPushToken(kit.env, 'dev1', 'id1', 'p1', token);
    expect(s.mac).not.toContain(token);
    expect(s.mac).toBe(await pushTokenMac(kit.env, token));
    const open = (dev: string, pass: string) =>
      openPushToken(kit.env, dev, 'id1', pass, s.mac, s.envelope);
    expect(await open('dev1', 'p1')).toBe(token);
    await expect(open('dev2', 'p1')).rejects.toBeInstanceOf(PushTokenUnsealableError);
    await expect(open('dev1', '')).rejects.toBeInstanceOf(PushTokenUnsealableError);
    expect(await openPushToken(kit.env, 'dev1', 'id1', 'p1', 'legacy', null)).toBe('legacy');
    expect((await sealPushToken(kit.env, 'dev9', 'id1', 'p1', token)).mac).toBe(s.mac);
  });
});
