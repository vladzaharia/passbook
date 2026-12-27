import { WorkerEntrypoint } from 'cloudflare:workers';
import { exchange } from '../../src/worker/modules/nfc/carrier-programmer/service.ts';
import { systemClock } from '../../src/worker/platform/clock.ts';
import { loadKekRing } from '../../src/worker/platform/crypto.ts';

interface Bindings {
  INVENTORY: D1Database;
  CUSTODY: D1Database;
  ISSUER_REF: string;
  REFERENCE_ROOT: string;
}

/** Isolated RPC only. No public route, tenant binding, issuance credentials or deployment configuration. */
export class CarrierProgrammer extends WorkerEntrypoint<Bindings> {
  async exchange(input: unknown) {
    const env = this.env;
    if (!env.INVENTORY || !env.CUSTODY || !env.ISSUER_REF || !env.REFERENCE_ROOT)
      throw new Error('Commissioning unavailable.');
    try {
      return await exchange(
        {
          clock: systemClock,
          inventory: env.INVENTORY,
          privateDb: env.CUSTODY,
          issuer: env.ISSUER_REF,
          host: 'passbook.mobile',
          referenceRoot: { KEK_V1: env.REFERENCE_ROOT },
          ring: await loadKekRing(env),
        },
        input,
      );
    } catch {
      throw new Error('Commissioning refused.');
    }
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
