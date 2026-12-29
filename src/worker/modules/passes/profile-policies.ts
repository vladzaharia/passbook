import type { TemplateManifest } from '../../../passkit/types.ts';
import {
  PassChecksSchema,
  type ProfileSharingPolicy,
  ProfileSharingPolicySchema,
  policyAllowsCheck,
  samePolicyVersion,
} from '../../../shared/contracts/profile-sharing.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireProfileActivation } from '../people/profile-rollout.ts';
import { readProfilePolicy } from '../templates/repo-profile-policies.ts';
import type { PassIssuanceExecution } from './create-types.ts';

export interface IssuedProfilePolicy {
  id: string;
  policy: ProfileSharingPolicy;
  termsJson: string;
  required: boolean;
  askAt: 'when_added' | 'first_scan';
}

export async function preparePassProfilePolicies(
  ctx: ServiceContext,
  orgId: string,
  mode: 'live' | 'test',
  manifest: TemplateManifest,
): Promise<IssuedProfilePolicy[]> {
  const parsed = PassChecksSchema.safeParse(
    manifest.scan?.profileChecks === undefined ? [] : manifest.scan.profileChecks,
  );
  if (!parsed.success || (parsed.data.length > 0 && mode !== 'test')) throw unavailable();
  if (parsed.data.some((check) => check.required)) requireProfileActivation(ctx, orgId, mode);
  const result: IssuedProfilePolicy[] = [];
  for (const check of parsed.data) {
    const termsJson = await readProfilePolicy(
      ctx.env.DB,
      orgId,
      mode,
      check.policyId,
      check.policyVersion,
    );
    if (!termsJson) throw unavailable();
    const policy = ProfileSharingPolicySchema.safeParse(JSON.parse(termsJson));
    if (!policy.success || !policyAllowsCheck(policy.data, check)) throw unavailable();
    if (
      result.some(
        (item) =>
          item.policy.familyId === policy.data.familyId &&
          item.policy.action === policy.data.action,
      )
    )
      throw unavailable();
    result.push({
      id: ctx.ids.id(),
      policy: policy.data,
      termsJson,
      required: check.required,
      askAt: check.askAt,
    });
  }
  return result;
}

export function unavailable(): ConflictError {
  return new ConflictError(
    'Detail sharing changed or is unavailable. Review the policy.',
    'TEMPLATE_RELEASE_CONFLICT',
  );
}

/** Reject a forged or malformed pin even when an internal caller bypasses preparation. */
export function validProfilePins(pins: IssuedProfilePolicy[]): boolean {
  const families = new Set<string>();
  for (const pin of pins) {
    let value: unknown;
    try {
      value = JSON.parse(pin.termsJson);
    } catch {
      return false;
    }
    const parsed = ProfileSharingPolicySchema.safeParse(value);
    if (
      !parsed.success ||
      !samePolicyVersion(parsed.data, pin.policy) ||
      !policyAllowsCheck(parsed.data, {
        policyId: pin.policy.policyId,
        policyVersion: pin.policy.version,
        required: pin.required,
        askAt: pin.askAt,
      })
    )
      return false;
    const family = `${pin.policy.action}:${pin.policy.familyId}`;
    if (families.has(family)) return false;
    families.add(family);
  }
  return pins.length <= 16;
}

/** An unknown automated source cannot establish what was disclosed before an external sale. */
export function allowsProfileIssuance(
  pins: readonly Pick<IssuedProfilePolicy, 'required'>[],
  execution: PassIssuanceExecution,
): boolean {
  return (
    !pins.some((pin) => pin.required) ||
    execution.kind === 'join' ||
    (execution.kind === 'tenant' && execution.authority?.kind === 'session')
  );
}
