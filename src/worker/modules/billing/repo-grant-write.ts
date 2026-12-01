import type { Grant } from '../../platform/authority.ts';
import type { GrantRow } from './repo-projection.ts';

type Row = Omit<GrantRow, 'source'>;

const id = (r: Pick<GrantRow, 'key' | 'source_id'>) => `${r.key}\u0000${r.source_id}`;

const same = (a: Row, b: Row) =>
  a.kind === b.kind && a.value === b.value && a.expires_at === b.expires_at && a.held === b.held;

/**
 * Brings the org's stored pack grants to `desired` inside a grant batch: removed rows are deleted, new or
 * changed rows upserted, unchanged rows untouched (a rewrite would fire the retention epoch triggers twice).
 * Written before the preset so the epoch triggers read them. A job grant pins the org; a platform grant passes `orgId`.
 */
export function writePackGrants(
  g: Grant,
  p: { stored: readonly GrantRow[]; desired: readonly Row[]; now: number; orgId?: string },
): void {
  const org = p.orgId === undefined ? {} : { org_id: p.orgId };
  const wanted = new Map(p.desired.map((r) => [id(r), r]));
  const had = new Map(p.stored.filter((r) => r.source === 'pack').map((r) => [id(r), r]));
  for (const [k, r] of had)
    if (!wanted.has(k))
      g.delete('org_entitlement_grants', {
        where: { ...org, source: 'pack', key: r.key, source_id: r.source_id },
      });
  for (const r of p.stored)
    if (r.source === 'catalog_notice' && r.expires_at !== null && r.expires_at <= p.now)
      g.delete('org_entitlement_grants', {
        where: { ...org, source: 'catalog_notice', key: r.key, source_id: r.source_id },
      });
  for (const [k, r] of wanted) {
    const old = had.get(k);
    if (old && same(old, r)) continue;
    g.upsert(
      'org_entitlement_grants',
      [
        ...Object.keys(org),
        'key',
        'kind',
        'value',
        'source',
        'source_id',
        'expires_at',
        'held',
        'updated_at',
      ],
      [
        ...Object.values(org),
        r.key,
        r.kind,
        r.value,
        'pack',
        r.source_id,
        r.expires_at,
        r.held,
        p.now,
      ],
      { update: ['kind', 'value', 'expires_at', 'held', 'updated_at'] },
    );
  }
}
