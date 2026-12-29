import type { Grant } from '../../platform/authority.ts';
import { type Check, exactlyOne, rawCheck } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { NewPassRow } from './repo-write-types.ts';

/** The release's immutable manifest and each active policy must still match the planned pins. */
export function profilePolicyChecks(row: NewPassRow): Check[] {
  const pins = row.profilePolicies ?? [];
  return [
    rawCheck(
      'release',
      `EXISTS (SELECT 1 FROM template_versions v WHERE v.template_id = ? AND v.version = ?
      AND (json_type(v.manifest, '$.scan.profileChecks') IS NULL OR json_type(v.manifest, '$.scan.profileChecks') = 'array')
      AND COALESCE(json_array_length(v.manifest, '$.scan.profileChecks'), 0) = ?)`,
      [row.templateId, row.templateVersion, pins.length],
    ),
    ...pins.flatMap((pin) => [
      rawCheck(
        'release',
        `EXISTS (SELECT 1 FROM template_versions v JOIN json_each(v.manifest, '$.scan.profileChecks') c
        WHERE v.template_id = ? AND v.version = ? AND json_extract(c.value, '$.policyId') = ?
          AND json_extract(c.value, '$.policyVersion') = ? AND json_extract(c.value, '$.required') = ?
          AND json_extract(c.value, '$.askAt') = ?)`,
        [
          row.templateId,
          row.templateVersion,
          pin.policy.policyId,
          pin.policy.version,
          pin.required ? 1 : 0,
          pin.askAt,
        ],
      ),
      exactlyOne(
        'profile_sharing_policies',
        {
          policy_id: pin.policy.policyId,
          version: pin.policy.version,
          terms_json: pin.termsJson,
          retired_at: null,
        },
        undefined,
        'release',
      ),
    ]),
  ];
}

export function insertProfilePolicyPins(g: Grant, row: NewPassRow): void {
  for (const pin of row.profilePolicies ?? []) {
    g.insertSelect(
      'pass_profile_policies',
      [
        'id',
        'release_id',
        'policy_id',
        'policy_version',
        'family_id',
        'action',
        'required',
        'ask_at',
        'terms_json',
        'created_at',
      ],
      [
        pin.id,
        row.release.id,
        pin.policy.policyId,
        pin.policy.version,
        pin.policy.familyId,
        pin.policy.action,
        pin.required,
        pin.askAt,
        pin.termsJson,
        row.now,
      ],
      { from: { table: 'passes', where: { id: row.id }, copy: { pass_id: 'id' } } },
    );
    g.assert('stale', [exists('pass_profile_policies', { id: pin.id })]);
  }
}
