import { Session } from './demo-client.ts';
import { DEMO_OWNER_SUB } from './demo-tenancy.ts';

/** One $25 goodwill credit with no expiry. Money routes need a fresh step-up, so the owner signs in again; the key makes a rerun a replay. */
export async function seedCredit(base: string, orgId: string): Promise<void> {
  try {
    const operator = new Session(base);
    await operator.oidc(DEMO_OWNER_SUB);
    await operator.send(
      'POST',
      `/api/v1/platform/orgs/${orgId}/billing/credits`,
      {
        amountMinor: 2500,
        currency: 'usd',
        reason: 'goodwill',
        note: 'Demo credit',
        expiresAt: null,
      },
      { 'idempotency-key': 'demo-seed-credit' },
    );
    console.log('  credit: $25 goodwill on Northwind');
  } catch (error) {
    console.warn(`  credit: skipped, ${(error as Error).message.slice(0, 200)}`);
  }
}
