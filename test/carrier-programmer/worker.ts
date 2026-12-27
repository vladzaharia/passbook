import { WorkerEntrypoint } from 'cloudflare:workers';
import { exchange } from '../../src/worker/modules/nfc/carrier-programmer/service.ts';
import {
  expireIssuerHolds,
  qualifyStation,
  stationExchange,
} from '../../src/worker/modules/nfc/carrier-programmer/station.ts';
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
  private async custody() {
    const env = this.env;
    if (!env.INVENTORY || !env.CUSTODY || !env.ISSUER_REF || !env.REFERENCE_ROOT)
      throw new Error('Commissioning unavailable.');
    return {
      clock: systemClock,
      inventory: env.INVENTORY,
      privateDb: env.CUSTODY,
      issuer: env.ISSUER_REF,
      host: 'passbook.mobile',
      referenceRoot: { KEK_V1: env.REFERENCE_ROOT },
      ring: await loadKekRing(env),
    };
  }

  async expireHolds() {
    return expireIssuerHolds(await this.custody());
  }

  async qualify(
    identity: Parameters<typeof qualifyStation>[1],
    observation: Parameters<typeof qualifyStation>[2],
  ) {
    return qualifyStation(await this.custody(), identity, observation);
  }

  async station(observation: Parameters<typeof stationExchange>[1], input: unknown) {
    return stationExchange(await this.custody(), observation, input);
  }

  async exchange(input: unknown) {
    try {
      return await exchange(await this.custody(), input);
    } catch {
      throw new Error('Commissioning refused.');
    }
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
