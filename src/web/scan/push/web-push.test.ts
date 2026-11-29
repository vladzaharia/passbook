import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropPush, enablePush, keyBytes, pushSupported, readPush } from './web-push.ts';

const KEY =
  'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';

function stubBrowser(over: { permission?: string; sub?: unknown } = {}) {
  const unsubscribe = vi.fn(async () => true);
  const subscription = {
    toJSON: () => ({
      endpoint: 'https://push.example.net/x',
      keys: { p256dh: 'pppppppp', auth: 'aaaaaaaa' },
    }),
    unsubscribe,
  };
  const pushManager = {
    getSubscription: vi.fn(async () => (over.sub === undefined ? null : over.sub)),
    subscribe: vi.fn(async () => subscription),
  };
  const reg = { pushManager };
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    permission: over.permission ?? 'default',
    requestPermission: vi.fn(async () => over.permission ?? 'granted'),
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: vi.fn(async () => reg), ready: Promise.resolve(reg) },
  });
  return { pushManager, subscription, unsubscribe };
}

const api = (state = { publicKey: KEY as string | null, subscribed: false }) => ({
  pushState: vi.fn(async () => state),
  pushSubscribe: vi.fn(async () => ({ ...state, subscribed: true })),
  pushUnsubscribe: vi.fn(async () => ({ ...state, subscribed: false })),
});

beforeEach(() => stubBrowser());
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('scanner web push', () => {
  it('decodes the VAPID key to 65 bytes', () => {
    expect(keyBytes(KEY)).toHaveLength(65);
  });

  it('is hidden without the Push API', async () => {
    vi.stubGlobal('PushManager', undefined);
    expect(pushSupported()).toBe(false);
    expect(await readPush(api())).toEqual({ kind: 'hidden' });
  });

  it('is hidden, not an error, when the server has no VAPID key', async () => {
    expect(await readPush(api({ publicKey: null, subscribed: false }))).toEqual({ kind: 'hidden' });
  });

  it('reports denied permission and a live subscription', async () => {
    stubBrowser({ permission: 'denied' });
    expect(await readPush(api())).toEqual({ kind: 'denied' });
    stubBrowser({ sub: {} });
    expect(await readPush(api({ publicKey: KEY, subscribed: true }))).toEqual({
      kind: 'ready',
      on: true,
      publicKey: KEY,
    });
  });

  it('subscribes and sends the keys to the server', async () => {
    const { pushManager } = stubBrowser();
    const a = api();
    expect(await enablePush(a, KEY)).toBe('on');
    expect(pushManager.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true }),
    );
    expect(a.pushSubscribe).toHaveBeenCalledWith({
      endpoint: 'https://push.example.net/x',
      keys: { p256dh: 'pppppppp', auth: 'aaaaaaaa' },
    });
  });

  it('does not subscribe when the permission is refused', async () => {
    const { pushManager } = stubBrowser({ permission: 'denied' });
    const a = api();
    expect(await enablePush(a, KEY)).toBe('denied');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(a.pushSubscribe).not.toHaveBeenCalled();
  });

  it('drops the server row and the browser subscription, and never throws', async () => {
    const { subscription, unsubscribe } = stubBrowser();
    stubBrowser({ sub: subscription });
    const a = api();
    a.pushUnsubscribe.mockRejectedValueOnce(new Error('offline'));
    await expect(dropPush(a)).resolves.toBeUndefined();
    expect(a.pushUnsubscribe).toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});
