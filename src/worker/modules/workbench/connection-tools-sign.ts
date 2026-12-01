import { signWebhook } from '../../connectors/lib/hmac.ts';
import { RECIPES } from '../../connectors/webhook-push/recipes/index.ts';
import type { ConnectionRow } from '../connections/repo.ts';

type Verifier = 'custom' | 'shopify' | 'stripe' | 'calcom' | 'woocommerce';

const enc = new TextEncoder();

async function mac(secret: string, text: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** Which signing scheme the sender of this connection uses, or null when a sample cannot be signed. */
export function verifierOf(conn: Pick<ConnectionRow, 'connectorType' | 'config'>): Verifier | null {
  if (conn.connectorType === 'http-json') return 'custom';
  const recipe = conn.config.recipe;
  if (conn.connectorType === 'webhook-push' && (recipe === undefined || recipe === 'custom'))
    return 'custom';
  if (typeof recipe !== 'string') return null;
  const found = (RECIPES as Record<string, { verifier: string } | undefined>)[String(recipe)];
  const id = found?.verifier;
  return id === 'shopify' || id === 'stripe' || id === 'calcom' || id === 'woocommerce' ? id : null;
}

/** Headers that sign `body` the way the sender does; the same secret the connection verifies with. */
export async function signHeaders(
  conn: Pick<ConnectionRow, 'connectorType' | 'config'>,
  verifier: Verifier,
  secret: string,
  body: string,
  nowMs: number,
): Promise<Record<string, string>> {
  const t = Math.floor(nowMs / 1000);
  switch (verifier) {
    case 'shopify':
      return { 'x-shopify-hmac-sha256': b64(await mac(secret, body)) };
    case 'woocommerce':
      return { 'x-wc-webhook-signature': b64(await mac(secret, body)) };
    case 'calcom':
      return { 'x-cal-signature-256': hex(await mac(secret, body)) };
    case 'stripe':
      return { 'stripe-signature': `t=${t},v1=${hex(await mac(secret, `${t}.${body}`))}` };
    default: {
      const webhook = (conn.config.webhook ?? {}) as {
        signatureHeader?: string;
        timestampHeader?: string;
      };
      return {
        [webhook.signatureHeader ?? 'x-wallet-signature']: await signWebhook(secret, t, body),
        [webhook.timestampHeader ?? 'x-wallet-timestamp']: String(t),
      };
    }
  }
}
