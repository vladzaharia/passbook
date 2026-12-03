import type { KekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { EndpointRow } from './repo-endpoints.ts';
import { activeSecrets } from './repo-secrets.ts';
import { openSecret } from './secrets.ts';

/**
 * The secrets this delivery signs with. One that fails to open (a moved row) is skipped, never sent. A
 * missing key ring is a platform fault, not the receiver's: it throws, so the queue retries the message.
 */
export async function openSecrets(
  ctx: ServiceContext,
  sender: { ring: () => Promise<KekRing> },
  endpoint: EndpointRow,
  now: number,
): Promise<string[]> {
  const rows = await activeSecrets(ctx.env.DB, endpoint, endpoint.id, now);
  if (rows.length === 0) return [];
  const ring = await sender.ring();
  const out: string[] = [];
  for (const row of rows) {
    try {
      out.push(
        await openSecret(ring, row.envelope, {
          secretId: row.id,
          orgId: endpoint.orgId,
          endpointId: endpoint.id,
          mode: endpoint.mode,
        }),
      );
    } catch {
      ctx.log.error('webhooks.secret_unavailable', {
        orgId: endpoint.orgId,
        endpointId: endpoint.id,
        code: 'SECRET_UNAVAILABLE',
      });
    }
  }
  return out;
}
