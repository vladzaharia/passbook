import type { ScanApi } from '../api/scan-api.ts';

type PushApi = Pick<ScanApi, 'pushState' | 'pushSubscribe' | 'pushUnsubscribe'>;

export function pushSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof PushManager !== 'undefined' &&
    typeof Notification !== 'undefined'
  );
}

/** VAPID keys arrive as base64url; the Push API wants bytes. */
export function keyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (publicKey.length % 4)) % 4);
  const raw = atob((publicKey + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return (await navigator.serviceWorker.getRegistration('/scan')) ?? undefined;
}

export type PushStatus =
  | { kind: 'hidden' }
  | { kind: 'ready'; on: boolean; publicKey: string }
  | { kind: 'denied' };

/** Hidden when the browser lacks the Push API or the platform has no VAPID keys. */
export async function readPush(api: PushApi): Promise<PushStatus> {
  if (!pushSupported()) return { kind: 'hidden' };
  const state = await api.pushState();
  if (!state.publicKey) return { kind: 'hidden' };
  if (Notification.permission === 'denied') return { kind: 'denied' };
  const sub = await (await registration())?.pushManager.getSubscription();
  return { kind: 'ready', on: state.subscribed && Boolean(sub), publicKey: state.publicKey };
}

/** Must run from a tap: the permission prompt needs a gesture. */
export async function enablePush(api: PushApi, publicKey: string): Promise<'on' | 'denied'> {
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const json = sub.toJSON();
  const { p256dh, auth } = json.keys ?? {};
  if (!json.endpoint || !p256dh || !auth) throw new Error('Push subscription has no keys.');
  await api.pushSubscribe({ endpoint: json.endpoint, keys: { p256dh, auth } });
  return 'on';
}

/** Server row first (it needs the session), then the browser's subscription. Never throws. */
export async function dropPush(api: PushApi): Promise<void> {
  if (!pushSupported()) return;
  try {
    await api.pushUnsubscribe();
  } catch (error) {
    // The server also deletes it on sign-out and unpair; a dead push endpoint is pruned on its 410.
    void error;
  }
  try {
    await (await (await registration())?.pushManager.getSubscription())?.unsubscribe();
  } catch (error) {
    // Nothing to remove if the worker is already gone.
    void error;
  }
}
