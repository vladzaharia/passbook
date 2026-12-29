import type { ProfileSharingPolicy } from '@/shared/contracts/profile-sharing.ts';
import { shareDuration, sharedField, sharedHistory } from '@/shared/copy/profile-sharing.ts';
import { formatFullIn } from '@/web/lib/format.ts';
import { localZone } from '@/web/lib/timezones.ts';
import { KeyValue } from '@/web/ui/index.ts';

function limit(value: ProfileSharingPolicy['cardOnly']) {
  if (!value) return 'Not allowed';
  return `Up to ${shareDuration(value.maxDurationSeconds)} · Ends ${formatFullIn(value.notAfter, localZone())}`;
}

function exceptions(policy: ProfileSharingPolicy) {
  return [
    { label: 'Card-only check', value: limit(policy.cardOnly) },
    { label: 'Desk skip', value: limit(policy.deskSkip?.allowed ? policy.deskSkip : undefined) },
  ];
}

export function ExceptionTerms({ policy }: { policy: ProfileSharingPolicy }) {
  return <KeyValue items={exceptions(policy)} />;
}

const assurance = {
  self: 'Self-reported',
  endpoint: 'Verified contact',
  verified: 'Verified',
};

export function PolicyTerms({
  policy,
  required,
}: {
  policy: ProfileSharingPolicy;
  required: boolean;
}) {
  const history = sharedHistory(policy.history);
  const use = policy.use === 'once' ? 'Once' : 'Ongoing';
  const channel = policy.channel === 'staff_view' ? 'Staff view' : 'Email delivery';
  return (
    <KeyValue
      items={[
        {
          label: 'Details',
          value: policy.outputs
            .map((output) => sharedField(output, policy.ageThreshold))
            .join(', '),
        },
        { label: 'Shared with', value: policy.audience },
        { label: 'Use', value: `${channel} · ${use} · ${shareDuration(policy.durationSeconds)}` },
        ...(required ? exceptions(policy) : []),
        ...(policy.datePolicy
          ? [
              {
                label: 'Date rule',
                value: `${policy.datePolicy.jurisdiction} · ${policy.datePolicy.timeZone}`,
              },
            ]
          : []),
        ...(policy.necessity ? [{ label: 'Necessity', value: policy.necessity }] : []),
        { label: 'Assurance', value: assurance[policy.assurance] },
        { label: 'History', value: history ?? 'None' },
        { label: 'Retention', value: policy.retention },
        {
          label: 'Updates',
          value: policy.updates === 'follow_updates' ? 'Follow changes' : 'Ask again',
        },
        ...(policy.alternative ? [{ label: 'Alternative', value: policy.alternative }] : []),
      ]}
    />
  );
}
