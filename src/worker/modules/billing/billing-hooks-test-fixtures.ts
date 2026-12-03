import { makeOrg } from '../../../../test/helpers/index.ts';
import { withProviderDefinitions } from '../../billing/registry.testing.ts';
import { type TestProviderScript, testProvider } from '../../billing/test-provider.testing.ts';
import { run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';

export const PROVIDER = 'tp';

export interface HooksKit {
  rk: RetentionKit;
  ctx: ServiceContext;
  script: TestProviderScript;
  restore: () => void;
  org(): Promise<string>;
}

/** A worker kit with the scriptable test provider registered under `tp`. */
export async function hooksKit(): Promise<HooksKit> {
  const rk = await retentionKit();
  const script: TestProviderScript = { calls: [] };
  const restore = withProviderDefinitions([testProvider(PROVIDER, script)]);
  return {
    rk,
    ctx: jobCtxOf(rk.kit),
    script,
    restore,
    org: async () => (await makeOrg(rk.kit.fx)).id,
  };
}

let seq = 0;

export interface SeedRow {
  orgId: string;
  op?: string;
  subject?: string;
  revision?: number;
  key: string;
  state?: string;
}

/** An outbox row as the business batch would have written it. */
export async function seedOutbox(k: HooksKit, row: SeedRow): Promise<string> {
  // The clock is frozen in tests, so v7 ids tie within a millisecond; the claim order needs a rising id.
  const id = `ob-${String(++seq).padStart(8, '0')}`;
  const now = k.rk.kit.clock.now();
  await run(
    k.rk.kit.env.DB,
    `INSERT INTO billing_outbox (id, org_id, provider, op, subject_id, subject_revision, idempotency_key,
       state, next_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      id,
      row.orgId,
      PROVIDER,
      row.op ?? 'customer.sync',
      row.subject ?? row.orgId,
      row.revision ?? 1,
      row.key,
      now,
      now,
      now,
    ],
  );
  return id;
}

export const stateOf = async (k: HooksKit, id: string) =>
  (await k.rk.kit.env.DB.prepare('SELECT * FROM billing_outbox WHERE id = ?').bind(id).first()) as {
    state: string;
    attempts: number;
    next_at: number;
    lease_token: string | null;
    last_error_code: string | null;
  };
