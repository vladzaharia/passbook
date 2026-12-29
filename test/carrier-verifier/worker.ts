import { WorkerEntrypoint } from 'cloudflare:workers';
import { verifyRpc } from '../../src/worker/modules/carriers/verifier-service.ts';
import type { IssuerVerifier } from '../../src/worker/modules/carriers/verify-presentation.ts';
import type { AppEnv } from '../../src/worker/platform/env.ts';
import { createServiceContext } from '../../src/worker/platform/service-context.ts';

interface Bindings extends AppEnv {
  /** Installed privately by the test harness. No tenant endpoint accepts these keys. */
  ISSUER_VERIFIER: IssuerVerifier;
}

/** Local, unexposed binding fixture. The main application has no default verifier or key material. */
export class CarrierVerifier extends WorkerEntrypoint<Bindings> {
  async reserve(input: unknown) {
    if (!this.env.ISSUER_VERIFIER || !this.env.DB) throw new Error('Verifier unavailable.');
    try {
      return await verifyRpc(createServiceContext(this.env), this.env.ISSUER_VERIFIER, input);
    } catch {
      throw new Error('Presentation refused.');
    }
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
