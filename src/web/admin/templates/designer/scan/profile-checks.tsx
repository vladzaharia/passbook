import { useInfiniteQuery } from '@tanstack/react-query';
import { ProfilePolicyPageSchema } from '@/shared/contracts/profile-policy-page.ts';
import type { PassCheck, ProfileSharingPolicy } from '@/shared/contracts/profile-sharing.ts';
import { profileChecks } from '@/shared/designer-ops/apply-profile-checks.ts';
import { formatFullIn } from '../../../../lib/format.ts';
import { localZone } from '../../../../lib/timezones.ts';
import { Button, SegmentedControl } from '../../../../ui/index.ts';
import { useDesigner } from '../context.tsx';
import { PickEdit } from '../controls.tsx';
import { useDesignerHost, useHostKey } from '../host.tsx';
import { ProfilePolicyEditor } from './profile-policy-editor.tsx';

function supported(policy: ProfileSharingPolicy, required: boolean) {
  if (!policy.allowedRequired.some((v) => v === required)) return false;
  if (policy.purpose === 'visit_receipt')
    return !required && policy.assurance === 'endpoint' && policy.use === 'once';
  return (
    policy.assurance === 'self' &&
    (['manager', 'staff', 'front-desk'].includes(policy.audienceId) ||
      policy.audienceId.startsWith('session/')) &&
    (required || (policy.history === 'none' && !policy.cardOnly && !policy.deskSkip?.allowed))
  );
}

export function ProfileChecks() {
  const { doc, edit, readOnly } = useDesigner();
  const { orgId, mode, api, kind, canApproveProfilePolicies } = useDesignerHost();
  const key = useHostKey();
  const policies = useInfiniteQuery({
    queryKey: ['profile-policies', orgId, ...key],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      api.get('/api/v1/templates/profile-policies', ProfilePolicyPageSchema, {
        query: { orgId, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    getNextPageParam: (page) => page.nextCursor,
    enabled: kind === 'admin' && mode === 'test' && Boolean(orgId),
    retry: false,
  });
  const checks = profileChecks(doc.manifest);
  if (kind !== 'admin' || mode !== 'test') return null;
  const loaded = policies.data?.pages.flatMap((page) => page.items) ?? [];
  const latest = new Map(loaded.map((p) => [p.policyId, p]));
  const selected = checks?.map((c) =>
    loaded.find((p) => p.policyId === c.policyId && p.version === c.policyVersion),
  );
  const choices = loaded.filter(
    (p) =>
      (supported(p, false) || supported(p, true)) &&
      !selected?.some((current) => current?.channel === p.channel) &&
      !checks?.some((c) => c.policyId === p.policyId),
  );
  const write = (next: PassCheck[]) => edit({ op: 'profile-checks', checks: next });
  return (
    <section className="grid gap-3" aria-label="Detail sharing">
      <h3 className="text-sm font-medium text-fg-strong">Detail sharing</h3>
      {policies.isError ? (
        <Button variant="outline" onClick={() => void policies.refetch()}>
          Retry policies
        </Button>
      ) : null}
      {canApproveProfilePolicies &&
      orgId &&
      !readOnly &&
      policies.isSuccess &&
      !policies.hasNextPage ? (
        <ProfilePolicyEditor
          key={orgId}
          orgId={orgId}
          policies={[...latest.values()]}
          reload={() => policies.refetch()}
        />
      ) : null}
      {checks === null ? (
        <p>Invalid detail sharing settings.</p>
      ) : (
        checks.map((check, index) => {
          const policy = loaded.find(
            (p) => p.policyId === check.policyId && p.version === check.policyVersion,
          );
          const newer = latest.get(check.policyId);
          const patch = (value: Partial<PassCheck>) =>
            write(checks.map((c, i) => (i === index ? { ...c, ...value } : c)));
          return (
            <div key={`${check.policyId}:${check.policyVersion}`} className="grid gap-2">
              <strong>
                {policy
                  ? `${policy.recipient}: ${policy.purpose.replaceAll('_', ' ')} · v${policy.version}`
                  : 'Unavailable policy'}
              </strong>
              {newer &&
              newer.version > check.policyVersion &&
              !readOnly &&
              (supported(newer, false) || supported(newer, true)) ? (
                <Button
                  variant="outline"
                  onClick={() =>
                    patch({
                      policyVersion: newer.version,
                      required: supported(newer, check.required)
                        ? check.required
                        : supported(newer, true),
                      askAt: newer.allowedAskAt.includes(check.askAt)
                        ? check.askAt
                        : (newer.allowedAskAt[0] ?? 'first_scan'),
                    })
                  }
                >
                  Use version {newer.version}
                </Button>
              ) : null}
              {policy && !supported(policy, check.required) && (
                <p>Choose supported sharing settings.</p>
              )}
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
                        disabled: readOnly || !supported(policy, false),
                      },
                      {
                        value: 'required',
                        label: 'Required',
                        disabled: readOnly || !supported(policy, true),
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
                      <dt>Desk skip</dt>
                      <dd>
                        {policy.deskSkip?.allowed
                          ? `Allowed for up to ${policy.deskSkip.maxDurationSeconds} seconds, until ${formatFullIn(policy.deskSkip.notAfter, localZone())}`
                          : 'Not allowed'}
                      </dd>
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
      {checks && checks.length < 16 && !readOnly && choices.length > 0 && (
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
                  required: !supported(policy, false),
                  askAt: policy.allowedAskAt.includes('when_added') ? 'when_added' : 'first_scan',
                },
              ]);
          }}
        />
      )}
      {policies.hasNextPage ? (
        <Button
          variant="outline"
          loading={policies.isFetchingNextPage}
          onClick={() => void policies.fetchNextPage()}
        >
          More policies
        </Button>
      ) : null}
    </section>
  );
}
