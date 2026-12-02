import { all, first } from '../../platform/db.ts';
import { appleSlotsUsed } from '../identities/repo-handles.ts';
import { managedIdentityCount } from '../identities/repo-provision.ts';

/** What the org holds of managed IDs and brands, counted the way the slot gate counts. */
export interface ManagedHold {
  apple: number;
  google: number;
  brands: number;
  /** The limit the org needs: the most of one provider, or the brands plus the org's own slot. */
  need: number;
}

/** A held ID or an active brand, named for a refusal or a notice. */
export interface ManagedObject {
  id: string;
  kind: 'apple' | 'google' | 'brand';
  /** The brand's name; the org's own name for the default. */
  brand: string;
  /** Pass type ID or issuer; null for a brand. */
  ref: string | null;
}

export async function managedHold(db: D1Database, orgId: string): Promise<ManagedHold> {
  // A brand id is never '', so every row and run counts.
  const [apple, google, brandRow] = await Promise.all([
    appleSlotsUsed(db, orgId, ''),
    managedIdentityCount(db, orgId, 'google'),
    first<{ n: number }>(
      db,
      "SELECT COUNT(*) AS n FROM brands WHERE org_id = ? AND status = 'active'",
      [orgId],
    ),
  ]);
  const brands = brandRow?.n ?? 0;
  return { apple, google, brands, need: Math.max(apple, google, brands > 0 ? brands + 1 : 0) };
}

/** Held IDs by brand, then the active brands newest first: the last ones are the excess. */
export async function managedObjects(
  db: D1Database,
  orgId: string,
  limit: number,
): Promise<{ objects: ManagedObject[]; held: ManagedHold }> {
  const held = await managedHold(db, orgId);
  const ids = await all<Omit<ManagedObject, 'kind'> & { kind: 'apple' | 'google' }>(
    db,
    `SELECT s.id AS id, 'apple' AS kind, COALESCE(b.name, o.name) AS brand, s.pass_type_identifier AS ref,
            s.brand_id IS NOT NULL AS own
       FROM signing_identities s JOIN orgs o ON o.id = s.org_id LEFT JOIN brands b ON b.id = s.brand_id
      WHERE s.org_id = ? AND s.provenance = 'managed' AND s.retired_at IS NULL
     UNION ALL
     SELECT c.id, 'google', COALESCE(b.name, o.name), 'Google issuer ' || c.identity_hint, c.brand_id IS NOT NULL
       FROM wallet_credentials c JOIN orgs o ON o.id = c.org_id LEFT JOIN brands b ON b.id = c.brand_id
      WHERE c.scope = 'org' AND c.org_id = ? AND c.provider = 'google' AND c.provenance = 'managed'
        AND c.revoked_at IS NULL AND c.retired_at IS NULL
     ORDER BY 5, 3, 4 LIMIT ?`,
    [orgId, orgId, limit],
  );
  const brands = await all<{ id: string; name: string }>(
    db,
    "SELECT id, name FROM brands WHERE org_id = ? AND status = 'active' ORDER BY created_at DESC, id DESC LIMIT ?",
    [orgId, limit],
  );
  return {
    held,
    objects: [
      ...ids,
      ...brands.map((b) => ({ id: b.id, kind: 'brand' as const, brand: b.name, ref: null })),
    ],
  };
}
