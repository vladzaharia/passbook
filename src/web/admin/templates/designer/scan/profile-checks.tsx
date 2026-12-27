import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { type PassCheck, ProfileSharingPolicySchema } from '@/shared/contracts/profile-sharing.ts';
import { profileChecks } from '@/shared/designer-ops/apply-profile-checks.ts';
import { Button, SegmentedControl } from '../../../../ui/index.ts';
import { useDesigner } from '../context.tsx';
import { PickEdit } from '../controls.tsx';
import { useDesignerHost, useHostKey } from '../host.tsx';

const List = z.strictObject({ items: z.array(ProfileSharingPolicySchema) });

export function ProfileChecks() {
  const { doc, edit, readOnly } = useDesigner();
  const { orgId, mode, api, kind } = useDesignerHost();
  const key = useHostKey();
  const policies = useQuery({
    queryKey: ['profile-policies', orgId, ...key],
    queryFn: ({ signal }) =>
      api.get('/api/v1/templates/profile-policies', List, { query: { orgId }, signal }),
    enabled: kind === 'admin' && mode === 'test' && Boolean(orgId),
    retry: false,
  });
  const checks = profileChecks(doc.manifest);
  if (kind !== 'admin' || mode !== 'test') return null;
  const choices = (policies.data?.items ?? []).filter(
    (p) =>
      !checks?.some((c) => c.policyId === p.policyId) &&
      p.allowedRequired.some((r) => !r) &&
      p.allowedAskAt.includes('when_added'),
  );
  const write = (next: PassCheck[]) => edit({ op: 'profile-checks', checks: next });
  return (
    <section className="grid gap-3" aria-label="Detail sharing">
      <h3 className="text-sm font-medium text-fg-strong">Detail sharing</h3>
      {checks === null ? (
        <p>Invalid detail sharing settings.</p>
      ) : (
        checks.map((check, index) => {
          const policy = policies.data?.items.find(
            (p) => p.policyId === check.policyId && p.version === check.policyVersion,
          );
          const patch = (value: Partial<PassCheck>) =>
            write(checks.map((c, i) => (i === index ? { ...c, ...value } : c)));
          return (
            <div key={`${check.policyId}:${check.policyVersion}`} className="grid gap-2">
              <strong>
                {policy
                  ? `${policy.recipient}: ${policy.purpose.replaceAll('_', ' ')} · v${policy.version}`
                  : 'Unavailable policy'}
              </strong>
              {policy && (
                <>
                  <SegmentedControl
                    label={`Sharing ${index + 1}`}
                    block
                    value={check.required ? 'required' : 'optional'}
                    onValueChange={(v) => patch({ required: v === 'required' })}
                    options={[
                      {
                        value: 'optional',
                        label: 'Optional',
                        disabled: readOnly || !policy.allowedRequired.some((r) => !r),
                      },
                      {
                        value: 'required',
                        label: 'Required',
                        disabled: readOnly || !policy.allowedRequired.some((r) => r),
                      },
                    ]}
                  />
                  <SegmentedControl
                    label={`Ask ${index + 1}`}
                    block
                    value={check.askAt}
                    onValueChange={(askAt) => patch({ askAt })}
                    options={[
                      {
                        value: 'when_added',
                        label: 'When added',
                        disabled: readOnly || !policy.allowedAskAt.includes('when_added'),
                      },
                      {
                        value: 'first_scan',
                        label: 'First scan',
                        disabled: readOnly || !policy.allowedAskAt.includes('first_scan'),
                      },
                    ]}
                  />
                  <div>
                    Preview: {policy.recipient} requests{' '}
                    {policy.outputs.join(', ').replaceAll('_', ' ')} for{' '}
                    {policy.purpose.replaceAll('_', ' ')}.
                  </div>
                  <dl className="grid gap-1 text-sm">
                    <div>
                      <dt>Use</dt>
                      <dd>
                        {policy.use}, {policy.channel.replaceAll('_', ' ')}
                      </dd>
                    </div>
                    <div>
                      <dt>Duration</dt>
                      <dd>{policy.durationSeconds} seconds</dd>
                    </div>
                    <div>
                      <dt>Audience</dt>
                      <dd>{policy.audience}</dd>
                    </div>
                    {policy.datePolicy && (
                      <div>
                        <dt>Date rule</dt>
                        <dd>
                          {policy.datePolicy.jurisdiction}, {policy.datePolicy.timeZone}
                        </dd>
                      </div>
                    )}
                    {policy.necessity && (
                      <div>
                        <dt>Necessity</dt>
                        <dd>{policy.necessity}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Assurance</dt>
                      <dd>{policy.assurance}</dd>
                    </div>
                    <div>
                      <dt>History</dt>
                      <dd>{policy.history.replaceAll('_', ' ')}</dd>
                    </div>
                    <div>
                      <dt>Retention</dt>
                      <dd>{policy.retention}</dd>
                    </div>
                    <div>
                      <dt>Updates</dt>
                      <dd>{policy.updates.replaceAll('_', ' ')}</dd>
                    </div>
                    {policy.alternative && (
                      <div>
                        <dt>Alternative</dt>
                        <dd>{policy.alternative}</dd>
                      </div>
                    )}
                  </dl>
                </>
              )}
              <Button
                variant="outline"
                disabled={readOnly}
                onClick={() => write(checks.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            </div>
          );
        })
      )}
      {checks && !readOnly && choices.length > 0 && (
        <PickEdit
          label="Add detail sharing"
          value=""
          options={[
            { value: '', label: 'Choose a policy' },
            ...choices.map((p) => ({
              value: `${p.policyId}:${p.version}`,
              label: `${p.recipient}: ${p.purpose.replaceAll('_', ' ')} · v${p.version}`,
            })),
          ]}
          onPick={(value) => {
            const policy = choices.find((p) => `${p.policyId}:${p.version}` === value);
            if (!readOnly && policy)
              write([
                ...checks,
                {
                  policyId: policy.policyId,
                  policyVersion: policy.version,
                  required: false,
                  askAt: 'when_added',
                },
              ]);
          }}
        />
      )}
    </section>
  );
}
