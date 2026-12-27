import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { ProfilePreflightResult } from '../../../shared/contracts/scan-profile-checks.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import type { Review } from '../scan/repo-profile-checks.ts';

// The shared terminal sees public terms and no private field values, account, request or pass ID.
export async function checkStep(
  row: Review,
  attemptId: string,
  expiresAt: number,
  now: number,
  canRefer = false,
): Promise<ProfilePreflightResult> {
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (
    policy.purpose !== 'day_pass_eligibility' ||
    policy.channel !== 'staff_view' ||
    (row.boundAttempt &&
      row.boundAttempt !== attemptId &&
      (!row.lobbyDeadline || row.lobbyDeadline <= now)) ||
    !policy.allowedRequired.includes(true) ||
    !policy.allowedAskAt.includes(row.askAt)
  )
    return { step: 'desk' };
  if (row.suppressed === 1) {
    // Only an authenticated stop can create a new private referral. Never ask for details again.
    if (canRefer && (row.state === 'declined' || row.state === 'withdrawn'))
      return { step: 'desk', attemptId };
    return { step: 'desk' };
  }
  if (row.state === 'approved') {
    if (
      !row.decisionId ||
      row.approvedAt === null ||
      row.suppressed !== 0 ||
      row.approvedAt + policy.durationSeconds * 1000 <= now
    )
      return { step: 'desk' };
    return { step: 'wait', attemptId };
  }
  if (row.state !== 'pending' && row.state !== 'upcoming') return { step: 'desk' };
  return {
    step: 'review',
    request: {
      attemptId,
      expiresAt,
      required: true,
      askAt: row.askAt,
      termsDigest: await sha256Base64Url(
        JSON.stringify(['profile-review-v1', row.terms, row.askAt, true]),
      ),
      recipient: policy.recipient,
      audience: policy.audience,
      purpose: policy.purpose,
      outputs: policy.outputs,
      use: policy.use,
      history: policy.history,
      updates: policy.updates,
      durationSeconds: policy.durationSeconds,
      retention: policy.retention,
      ...(policy.necessity ? { necessity: policy.necessity } : {}),
      ...(policy.alternative ? { alternative: policy.alternative } : {}),
      ...(policy.ageThreshold === undefined ? {} : { ageThreshold: policy.ageThreshold }),
    },
  };
}
