import { Session } from './demo-client.ts';
import { DEMO_OWNER_SUB } from './demo-tenancy.ts';

const DAY = 86_400_000;
type Step = 'rated' | 'invoiced' | 'paid';

interface Statement {
  id: string;
  status: string;
  revision: number;
  totalMinor: number;
  issuedAt: number | null;
  timeZone: string;
}

/** A calendar date in the statement's zone. The dates come from the statement's own issue time, so a rerun asks for the same ones. */
const dayIn = (ms: number, zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(ms);

/** One statement per org (closing billing leaves a single final one), each taken as far as `to`. */
export const STATEMENT_STEPS = (orgs: { northwind: string; harbor: string; henrys: string }) =>
  [
    { orgId: orgs.henrys, to: 'rated', invoice: 'DEMO-0001' },
    { orgId: orgs.harbor, to: 'invoiced', invoice: 'DEMO-0002' },
    { orgId: orgs.northwind, to: 'paid', invoice: 'DEMO-0003' },
  ] as { orgId: string; to: Step; invoice: string }[];

/** Money routes need a fresh step-up, so the owner signs in again; every call has a fixed key, so a rerun replays. */
export async function seedStatements(
  base: string,
  orgs: { northwind: string; harbor: string; henrys: string },
): Promise<void> {
  const operator = new Session(base);
  await operator.oidc(DEMO_OWNER_SUB);
  const at = (orgId: string, sid: string, action: string, body: object) =>
    operator.send<Statement>('POST', `/api/v1/platform/billing/statements/${sid}/${action}`, body, {
      'idempotency-key': `demo-seed-${orgId}-${action}`,
    });
  const find = async (orgId: string) =>
    (
      await operator.get<{ items: Statement[] }>(
        `/api/v1/platform/billing/statements?orgId=${orgId}&limit=1`,
      )
    ).items[0];

  for (const { orgId, to, invoice } of STATEMENT_STEPS(orgs)) {
    try {
      let s = await find(orgId);
      if (!s) {
        await operator.send(
          'POST',
          `/api/v1/platform/orgs/${orgId}/billing/plan`,
          {
            plan: 'standard',
            interval: 'month',
          },
          { 'idempotency-key': `demo-seed-${orgId}-plan` },
        );
        await operator.send('POST', `/api/v1/orgs/${orgId}/billing/close`, undefined, {
          'idempotency-key': `demo-seed-${orgId}-close`,
        });
        s = await find(orgId);
      }
      if (!s || to === 'rated') continue;
      if (s.status === 'rated') s = await at(orgId, s.id, 'approve', { revision: s.revision });
      if (s.status === 'approved') s = await at(orgId, s.id, 'issue', { revision: s.revision });
      const issuedAt = s.issuedAt ?? 0;
      s = await at(orgId, s.id, 'mark-invoiced', {
        revision: s.revision,
        number: invoice,
        dueDate: dayIn(issuedAt + 14 * DAY, s.timeZone),
      });
      if (to === 'paid')
        await at(orgId, s.id, 'mark-paid', {
          revision: s.revision,
          amountMinor: s.totalMinor,
          paidOn: dayIn(issuedAt, s.timeZone),
          reference: 'demo wire',
        });
    } catch (error) {
      console.warn(`  statement: ${orgId} skipped, ${(error as Error).message.slice(0, 200)}`);
    }
  }
  console.log('  statements: rated, invoiced and paid');
}
