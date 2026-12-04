import { first } from '../../platform/db.ts';
import { notPreviewOnlySql } from '../developer/repo-fence.ts';
import type { WalletProvider } from './instance-types.ts';

export interface EnrolmentGateRow {
  credential_id: string | null;
  credential_source_id?: string | null;
  enabled_at?: number | null;
  platform_hold_at?: number | null;
  revoked_at: number | null;
}

export function findEnrolmentGateRow(
  db: D1Database,
  provider: WalletProvider,
  orgId: string,
  mode: 'live' | 'test',
  brandId: string | null = null,
): Promise<EnrolmentGateRow | null> {
  return first<EnrolmentGateRow>(
    db,
    `SELECT credential_id, credential_source_id, enabled_at, platform_hold_at, revoked_at FROM wallet_provider_accounts
     WHERE org_id = ? AND mode = ? AND provider = ? AND brand_id IS ?`,
    [orgId, mode, provider, brandId],
  );
}

export function findEnrolmentGateRowById(
  db: D1Database,
  accountId: string,
  orgId: string,
  mode: 'live' | 'test',
  provider: WalletProvider,
): Promise<EnrolmentGateRow | null> {
  return first<EnrolmentGateRow>(
    db,
    `SELECT credential_id, credential_source_id, enabled_at, platform_hold_at, revoked_at FROM wallet_provider_accounts
     WHERE id = ? AND org_id = ? AND mode = ? AND provider = ?`,
    [accountId, orgId, mode, provider],
  );
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/;

/** Whether the org's plan includes the provider's wallet (`wallet.<provider>`). No row denies. */
export async function walletEntitled(
  db: D1Database,
  provider: WalletProvider,
  orgId: string,
): Promise<boolean> {
  // A developer org's plan never includes a wallet, whatever an override says.
  const row = await first<{ value: string }>(
    db,
    `SELECT v.value FROM org_entitlement_values v JOIN orgs o ON o.id = v.org_id
     WHERE v.org_id = ? AND v.key = ? AND o.kind != 'developer'`,
    [orgId, `wallet.${provider}`],
  );
  return row?.value === '1';
}

/**
 * Trusted SQL predicate for the org layer: the enrolment the instance uses may issue, and the org's plan
 * includes the provider (`wallet.<provider>`; no row denies). `accountSql` is that enrolment's id; NULL or
 * omitted means the org enrolment. A brand enrolment also needs the org enrolment, so a disabled org
 * enrolment is never masked by an enabled brand one.
 */
export function walletEnrolmentIssuesSql(
  orgSql: string,
  modeSql: string,
  providerSql: string,
  accountSql = 'NULL',
): string {
  if (![orgSql, modeSql, providerSql, accountSql].every((x) => IDENT.test(x)))
    throw new Error('Invalid trusted wallet enrolment identifier');
  const issues = (a: string, match: string) =>
    `EXISTS (SELECT 1 FROM wallet_provider_accounts ${a} WHERE ${a}.org_id = ${orgSql}
    AND ${a}.mode = ${modeSql} AND ${a}.provider = ${providerSql} AND ${match}
    AND ${a}.revoked_at IS NULL AND ${a}.platform_hold_at IS NULL AND ${a}.enabled_at IS NOT NULL)`;
  return `${issues('gate_o', 'gate_o.brand_id IS NULL')}
    AND (${accountSql} IS NULL OR ${issues('gate_a', `gate_a.id = ${accountSql}`)})
    AND EXISTS (SELECT 1 FROM org_entitlement_values gate_e WHERE gate_e.org_id = ${orgSql}
    AND gate_e.key = 'wallet.' || ${providerSql} AND gate_e.value = '1')
    AND ${notPreviewOnlySql(orgSql)}`;
}
