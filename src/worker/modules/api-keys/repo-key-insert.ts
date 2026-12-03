import type { ApiKeyRow } from './repo-row.ts';

/** The columns a grant writes of a new key, besides its id and the tenant it supplies. */
export function keyInsert(key: ApiKeyRow): {
  columns: string[];
  values: (string | number | null)[];
} {
  return {
    columns: [
      'name',
      'prefix',
      'key_hash',
      'scopes',
      'created_by',
      'created_at',
      'expires_at',
      'kind',
      'roles',
      'membership_id',
      'restricted',
      'ip_allow',
      'secret_label',
      'parent_key_id',
      'rotated_from',
      'created_by_key',
      'rate_tier',
      'created_amr',
      'origin',
    ],
    values: [
      key.name,
      key.prefix,
      key.key_hash,
      key.scopes,
      key.created_by,
      key.created_at,
      key.expires_at,
      key.kind,
      key.roles,
      key.membership_id,
      key.restricted,
      key.ip_allow,
      key.secret_label,
      key.parent_key_id,
      key.rotated_from,
      key.created_by_key,
      // A key's own tier follows it through rotation; the caller of a new key checked it against the plan.
      key.rate_tier,
      key.created_amr,
      key.origin ?? 'app',
    ],
  };
}
