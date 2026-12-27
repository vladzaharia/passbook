import { useEffect, useRef, useState } from 'react';
import {
  type ProfileSharingPolicy,
  ProfileSharingPolicySchema,
  samePolicyVersion,
} from '@/shared/contracts/profile-sharing.ts';
import {
  CheckboxField,
  FormDialog,
  FormField,
  Input,
  SegmentedControl,
  Select,
  toast,
} from '../../../../ui/index.ts';
import { useDesignerHost } from '../host.tsx';

type Policy = ProfileSharingPolicy;
type Output = Policy['outputs'][number];
const fields = [
  ['full_name', 'Full name'],
  ['portrait', 'Photo'],
  ['city', 'City'],
  ['age_range', 'Age range'],
  ['age_threshold', 'Minimum age'],
] as const;
const audience = [
  { value: 'front-desk', label: 'Front desk' },
  { value: 'staff', label: 'Staff' },
  { value: 'manager', label: 'Managers' },
];
const days = [
  { value: 'once', label: 'One visit' },
  { value: 'ongoing', label: 'Ongoing' },
] as const;

export function canRevise(policy: Policy) {
  return (
    policy.purpose === 'visit_receipt' ||
    (policy.assurance === 'self' &&
      !policy.cardOnly &&
      !policy.deskSkip &&
      audience.some((item) => item.value === policy.audienceId) &&
      policy.outputs.every((name) => fields.some(([key]) => key === name)))
  );
}

export function PolicyForm({
  policy,
  orgId,
  options,
  select,
  close,
  reload,
}: {
  policy?: Policy | undefined;
  orgId: string;
  options: { value: string; label: string }[];
  select: (id: string) => void;
  close: () => void;
  reload: () => Promise<unknown>;
}) {
  const { api, orgName } = useDesignerHost();
  const [purpose, setPurpose] = useState<string>(policy?.purpose ?? 'day_pass_eligibility');
  const [name, setName] = useState(policy?.recipient ?? orgName ?? '');
  const [role, setRole] = useState(policy?.audienceId ?? 'front-desk');
  const [use, setUse] = useState<string>(policy?.use ?? 'once');
  const [outputs, setOutputs] = useState<Output[]>(policy?.outputs ?? []);
  const [namesHistory, setNamesHistory] = useState(policy?.history.includes('names') ?? false);
  const [photoHistory, setPhotoHistory] = useState(policy?.history.includes('portraits') ?? false);
  const [retention, setRetention] = useState(policy?.retention ?? '');
  const [alternative, setAlternative] = useState(policy?.alternative ?? '');
  const [duration, setDuration] = useState(String(policy?.durationSeconds ?? 3600));
  const [age, setAge] = useState(String(policy?.ageThreshold ?? 18));
  const [id] = useState(() => policy?.policyId ?? crypto.randomUUID());
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const receipt = purpose === 'visit_receipt';
  const names = outputs.includes('full_name');
  const portraits = outputs.includes('portrait');
  const ongoing = !receipt && use === 'ongoing';
  const canRequire = policy?.allowedRequired.some((flag) => flag) ?? true;
  const includeNames = canRequire && ongoing && names && namesHistory;
  const includePhotos = canRequire && ongoing && portraits && photoHistory;
  const target = audience.find((a) => a.value === role);
  const candidate = ProfileSharingPolicySchema.safeParse({
    policyId: id,
    version: (policy?.version ?? 0) + 1,
    familyId: policy?.familyId ?? id,
    recipientId: policy?.recipientId ?? orgId,
    recipient: name.trim(),
    purpose,
    action: 'check_in',
    beneficiary: policy?.beneficiary ?? 'pass_beneficiary',
    durationSeconds: Number(duration),
    retention: retention.trim(),
    allowedAskAt: policy?.allowedAskAt ?? ['when_added', 'first_scan'],
    ...(receipt
      ? {
          audienceId: policy?.audienceId ?? 'beneficiary',
          audience: policy?.audience ?? 'Beneficiary',
          allowedRequired: [false],
          outputs: ['email'],
          channel: 'email_delivery',
          use: 'once',
          assurance: 'endpoint',
          updates: 'reauthorize',
          history: 'none',
        }
      : {
          audienceId: role,
          audience: target?.label ?? policy?.audience,
          allowedRequired:
            includeNames || includePhotos ? [true] : (policy?.allowedRequired ?? [false, true]),
          outputs,
          channel: 'staff_view',
          use,
          assurance: 'self',
          updates: ongoing ? 'follow_updates' : 'reauthorize',
          history:
            includeNames && includePhotos
              ? 'permitted_names_and_portraits'
              : includeNames
                ? 'permitted_names'
                : includePhotos
                  ? 'permitted_portraits'
                  : 'none',
          ...(alternative.trim() ? { alternative: alternative.trim() } : {}),
          ...(policy?.necessity ? { necessity: policy.necessity } : {}),
          ...(outputs.includes('age_threshold') ? { ageThreshold: Number(age) } : {}),
          ...(outputs.includes('age_threshold') || outputs.includes('age_range')
            ? {
                datePolicy: {
                  ruleId: 'civil',
                  version: 1,
                  jurisdiction: 'US-WA',
                  timeZone: 'America/Los_Angeles',
                },
              }
            : {}),
        }),
  });

  async function approve() {
    if (!candidate.success)
      throw new Error(candidate.error.issues[0]?.message ?? 'Check this policy.');
    const run = new AbortController();
    request.current = run;
    const result = await api.post(
      '/api/v1/templates/profile-policies',
      ProfileSharingPolicySchema,
      candidate.data,
      { query: { orgId }, signal: run.signal },
    );
    if (run.signal.aborted) return;
    if (!samePolicyVersion(candidate.data, result))
      throw new Error('Policy changed. Review it again.');
    await reload();
    if (!run.signal.aborted) {
      toast.success('Policy approved');
      close();
    }
  }
  return (
    <FormDialog
      open
      title={policy ? 'Revise Test policy' : 'New Test policy'}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      submitLabel="Approve policy"
      onSubmit={approve}
    >
      {policy ? (
        <FormField label="Policy">
          {(props) => (
            <Select {...props} value={policy.policyId} options={options} onValueChange={select} />
          )}
        </FormField>
      ) : (
        <SegmentedControl
          label="Purpose"
          block
          value={purpose}
          onValueChange={setPurpose}
          options={[
            { value: 'day_pass_eligibility', label: 'Check-in' },
            { value: 'visit_receipt', label: 'Visit receipt' },
          ]}
        />
      )}
      <FormField label="Recipient">
        {(props) => (
          <Input
            {...props}
            maxLength={80}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </FormField>
      {receipt ? (
        <p className="text-sm">Email · Optional · One visit</p>
      ) : (
        <>
          <FormField label="Audience">
            {(props) => (
              <Select {...props} value={role} options={audience} onValueChange={setRole} />
            )}
          </FormField>
          {policy ? (
            <p className="text-sm">{use === 'once' ? 'One visit' : 'Ongoing'}</p>
          ) : (
            <SegmentedControl label="Use" block value={use} onValueChange={setUse} options={days} />
          )}
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Details</legend>
            {fields.map(([value, label]) => (
              <CheckboxField
                key={value}
                label={label}
                checked={outputs.includes(value)}
                disabled={
                  value === 'age_range'
                    ? outputs.includes('age_threshold')
                    : value === 'age_threshold' && outputs.includes('age_range')
                }
                onCheckedChange={(checked) =>
                  setOutputs(
                    checked ? [...outputs, value] : outputs.filter((item) => item !== value),
                  )
                }
              />
            ))}
          </fieldset>
          {outputs.includes('age_threshold') ? (
            <FormField label="Minimum age in years">
              {(props) => (
                <Input
                  {...props}
                  required
                  type="number"
                  min={0}
                  max={120}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                />
              )}
            </FormField>
          ) : null}
          {canRequire && ongoing && names ? (
            <CheckboxField
              label="Previous names"
              checked={namesHistory}
              onCheckedChange={(v) => setNamesHistory(v === true)}
            />
          ) : null}
          {canRequire && ongoing && portraits ? (
            <CheckboxField
              label="Previous photos"
              checked={photoHistory}
              onCheckedChange={(v) => setPhotoHistory(v === true)}
            />
          ) : null}
          <FormField label="Alternative for a required check">
            {(props) => (
              <Input
                {...props}
                required={canRequire}
                maxLength={240}
                value={alternative}
                onChange={(e) => setAlternative(e.target.value)}
              />
            )}
          </FormField>
        </>
      )}
      <FormField label="Duration in seconds">
        {(props) => (
          <Input
            {...props}
            required
            type="number"
            min={1}
            max={31536000}
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        )}
      </FormField>
      <FormField label="Retention">
        {(props) => (
          <Input
            {...props}
            required
            maxLength={240}
            value={retention}
            onChange={(e) => setRetention(e.target.value)}
          />
        )}
      </FormField>
    </FormDialog>
  );
}
