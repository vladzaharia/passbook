import { WorkerEntrypoint } from 'cloudflare:workers';
import type {
  RecordPin,
  RecordSigner,
  ReservedRecord,
} from '../../../src/shared/contracts/record-custody.ts';
import { issuer } from './issuer.ts';

type Secrets = { TEST_RECORD_KEYRING?: string };

/** Only a private binding can call this Test issuer. No generic signing or key export methods. */
export class RecordIssuer extends WorkerEntrypoint<Secrets> implements RecordSigner {
  ready(pin: RecordPin) {
    return issuer(this.env.TEST_RECORD_KEYRING, Date.now()).ready(pin);
  }

  sign(record: ReservedRecord) {
    return issuer(this.env.TEST_RECORD_KEYRING, Date.now()).sign(record);
  }
}

export default {
  fetch: () => new Response('Not found', { status: 404 }),
} satisfies ExportedHandler<Secrets>;
