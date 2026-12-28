import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { IdSchema } from '@/shared/contracts/common.ts';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { ProfilePolicyPageSchema } from '@/shared/contracts/profile-policy-page.ts';
import {
  type ProfileAttachment as Attachment,
  ProfileAttachmentStateSchema,
  type ProfileSharingPolicy,
} from '@/shared/contracts/profile-sharing.ts';
import { shareDuration, sharedField, sharedHistory } from '@/shared/copy/profile-sharing.ts';
import { api } from '@/web/lib/api.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import {
  Button,
  Callout,
  Dialog,
  DialogContent,
  FormField,
  KeyValue,
  SegmentedControl,
  Select,
  SkeletonRows,
  toast,
} from '@/web/ui/index.ts';
import { canMutatePass, passKeys } from '../api.ts';

type Props = { pass: PassDetailDto };
const timing = { when_added: 'When added', first_scan: 'First scan' };
const title = (policy: ProfileSharingPolicy) =>
  `${policy.recipient} · ${policy.purpose === 'visit_receipt' ? 'Visit receipt' : 'Check-in eligibility'} · v${policy.version}`;

export function ProfileAttachment({ pass }: Props) {
  const mode = useMode();
  const { membership } = useOrgScope();
  if (
    mode !== 'test' ||
    pass.mode !== 'test' ||
    pass.status !== 'active' ||
    pass.removedAt != null ||
    membership?.orgId !== pass.orgId ||
    membership.revokedAt !== null ||
    !membership.capabilities.includes('passes:operate') ||
    !membership.capabilities.includes('templates:review') ||
    !membership.capabilities.includes('templates:author')
  )
    return null;
  return (
    <AttachmentPanel
      key={`${membership.userId}:${pass.orgId}:${pass.id}`}
      pass={pass}
      userId={membership.userId}
    />
  );
}

function AttachmentPanel({ pass, userId }: Props & { userId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      <h3 className="font-medium">Detail sharing</h3>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Review policies
      </Button>
      {open ? (
        <Dialog open onOpenChange={setOpen}>
          <AttachmentForm pass={pass} userId={userId} close={() => setOpen(false)} />
        </Dialog>
      ) : null}
    </div>
  );
}

function AttachmentForm({ pass, userId, close }: Props & { userId: string; close: () => void }) {
  const client = useQueryClient();
  const [selection, setSelection] = useState('');
  const [askAt, setAskAt] = useState<'first_scan' | 'when_added'>('when_added');
  const retry = useRef<{ key: string; payload: string } | null>(null);
  const path = `/api/v1/passes/${encodeURIComponent(pass.id)}/profile-policies`;
  const key = ['admin', 'passes', 'profile-policies', userId, pass.orgId, pass.id];
  const current = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get(path, ProfileAttachmentStateSchema, { signal }),
    gcTime: 0,
    retry: false,
  });
  const registry = useInfiniteQuery({
    queryKey: [...key, 'registry'],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      api.get('/api/v1/templates/profile-policies', ProfilePolicyPageSchema, {
        query: { orgId: pass.orgId, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    getNextPageParam: (page) => page.nextCursor,
    gcTime: 0,
    retry: false,
  });
  const save = useMutation({
    mutationFn: async (body: Attachment) => {
      if (!canMutatePass(client, pass, userId)) throw new Error('Reload the pass.');
      const payload = JSON.stringify(body);
      if (retry.current?.payload !== payload) retry.current = { payload, key: crypto.randomUUID() };
      return api.post(path, z.strictObject({ id: IdSchema }), body, {
        headers: { 'idempotency-key': retry.current.key },
      });
    },
    onSuccess: () => {
      if (canMutatePass(client, pass, userId)) toast.success('Optional request added');
      close();
      void client.invalidateQueries({ queryKey: passKeys.detail(pass.id) });
    },
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
  const state = current.data;
  const policies = registry.data?.pages.flatMap((page) => page.items) ?? [];
  const latest = new Map(policies.map((policy) => [policy.policyId, policy]));
  const choices = [...latest.values()].filter(
    (policy) =>
      policy.allowedRequired.some((r) => !r) &&
      !state?.policies.some((item) => item.policyId === policy.policyId),
  );
  const idOf = (p: ProfileSharingPolicy) =>
    `${p.policyId}/${p.version}/${state?.expectedOwnerGeneration}/${state?.expectedPolicyEpoch}`;
  const selected = choices.find((policy) => idOf(policy) === selection);
  const busy = save.isPending || current.isFetching || registry.isFetching;
  function choose(value: string) {
    const policy = choices.find((p) => idOf(p) === value);
    setSelection(value);
    setAskAt(policy?.allowedAskAt.includes('when_added') ? 'when_added' : 'first_scan');
    save.reset();
  }
  return (
    <DialogContent
      title="Detail sharing"
      footer={
        <Button variant="secondary" onClick={close} disabled={save.isPending}>
          Close
        </Button>
      }
    >
      <div className="grid min-w-0 gap-4">
        {current.isError || registry.isError ? (
          <Callout
            tone="danger"
            actions={
              <Button
                variant="secondary"
                onClick={() => void client.invalidateQueries({ queryKey: key })}
              >
                Retry
              </Button>
            }
          >
            {errorMessage(current.error ?? registry.error)}
          </Callout>
        ) : !state || !registry.data ? (
          <SkeletonRows rows={2} label="Loading policies" />
        ) : (
          <>
            {state.policies.map((item) => {
              const policy = policies.find(
                (p) => p.policyId === item.policyId && p.version === item.policyVersion,
              );
              return (
                <div className="grid gap-1 text-sm break-words" key={item.policyId}>
                  <strong>
                    {policy
                      ? title(policy)
                      : `Policy ${item.policyId.slice(-8)} · v${item.policyVersion}`}
                  </strong>
                  <span>
                    {item.required ? 'Required' : 'Optional'} · {timing[item.askAt]}
                  </span>
                </div>
              );
            })}
            {registry.hasNextPage ? (
              <Button
                disabled={busy}
                variant="secondary"
                onClick={() => void registry.fetchNextPage()}
              >
                Load more policies
              </Button>
            ) : choices.length && state.policies.length < 16 ? (
              <>
                <FormField label="Optional policy">
                  {(props) => (
                    <Select
                      {...props}
                      tall
                      placeholder="Choose a policy"
                      value={selected ? selection : ''}
                      disabled={busy}
                      onValueChange={choose}
                      options={choices.map((p) => ({ value: idOf(p), label: title(p) }))}
                    />
                  )}
                </FormField>
                {selected ? (
                  <>
                    <PolicyReview policy={selected} />
                    <SegmentedControl
                      label="Ask"
                      block
                      value={askAt}
                      onValueChange={setAskAt}
                      options={[
                        {
                          value: 'when_added',
                          label: timing.when_added,
                          disabled: busy || !selected.allowedAskAt.includes('when_added'),
                        },
                        {
                          value: 'first_scan',
                          label: timing.first_scan,
                          disabled: busy || !selected.allowedAskAt.includes('first_scan'),
                        },
                      ]}
                    />
                    <Button
                      disabled={busy || !selected.allowedAskAt.includes(askAt)}
                      onClick={() =>
                        save.mutate({
                          expectedOwnerGeneration: state.expectedOwnerGeneration,
                          expectedPolicyEpoch: state.expectedPolicyEpoch,
                          check: {
                            policyId: selected.policyId,
                            policyVersion: selected.version,
                            askAt,
                            required: false,
                          },
                        })
                      }
                    >
                      Add optional request
                    </Button>
                  </>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-fg-muted">No optional policies available.</p>
            )}
            {save.isError ? <Callout tone="danger">{errorMessage(save.error)}</Callout> : null}
          </>
        )}
      </div>
    </DialogContent>
  );
}

function PolicyReview({ policy }: { policy: ProfileSharingPolicy }) {
  const history = sharedHistory(policy.history);
  return (
    <KeyValue
      items={[
        { label: 'Shared with', value: policy.audience },
        {
          label: 'Details',
          value: [
            ...policy.outputs.map((output) => sharedField(output, policy.ageThreshold)),
            ...(history ? [history] : []),
          ].join(', '),
        },
        {
          label: 'Use',
          value: `${policy.use === 'once' ? 'Once' : 'Ongoing'} · ${shareDuration(policy.durationSeconds)}`,
        },
        { label: 'Retention', value: policy.retention },
        {
          label: 'Updates',
          value: policy.updates === 'follow_updates' ? 'Follow changes' : 'Ask again',
        },
      ]}
    />
  );
}
