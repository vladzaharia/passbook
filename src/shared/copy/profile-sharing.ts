import type { ProfileSharingPolicy, SharingCondition } from '../contracts/profile-sharing.ts';

const labels: Record<string, string> = {
  full_name: 'Full name',
  age_threshold: 'Age check',
  age_range: 'Age range',
  age: 'Age',
  birth_date: 'Date of birth',
  email: 'Email',
  city: 'City only',
  address: 'Address',
  portrait: 'Photo',
};

export function sharedField(output: string, threshold?: number) {
  return output === 'age_threshold' && threshold !== undefined
    ? `Age ${threshold} or older`
    : (labels[output] ?? output);
}

export function sharedHistory(history: string) {
  switch (history) {
    case 'permitted_names':
      return 'Previous names';
    case 'permitted_portraits':
      return 'Previous photos';
    case 'permitted_names_and_portraits':
      return 'Previous names and photos';
    default:
      return null;
  }
}

export function shareDuration(seconds: number) {
  const unit =
    seconds % 86400 === 0
      ? (['day', seconds / 86400] as const)
      : seconds % 3600 === 0
        ? (['hour', seconds / 3600] as const)
        : seconds % 60 === 0
          ? (['minute', seconds / 60] as const)
          : (['second', seconds] as const);
  return `${unit[1]} ${unit[0]}${unit[1] === 1 ? '' : 's'}`;
}

export function requiredCondition(
  policy: ProfileSharingPolicy,
  askAt: SharingCondition['askAt'],
): SharingCondition {
  const history = sharedHistory(policy.history);
  return {
    recipient: policy.recipient,
    audience: policy.audience,
    fields: [
      ...policy.outputs.map((output) => sharedField(output, policy.ageThreshold)),
      ...(history ? [history] : []),
    ],
    askAt,
    alternative: policy.alternative ?? '',
  };
}

export function conditionText(condition: SharingCondition) {
  const when = condition.askAt === 'when_added' ? 'When added' : 'At first scan';
  return `${condition.recipient} · Required for check-in · ${when}. ${condition.audience} requests ${condition.fields.join(', ')}. Alternative: ${condition.alternative}`;
}
