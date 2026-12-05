import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { API_KEY_RATE_TIERS } from '@/shared/contracts/api-keys.ts';
import type { OrgCapability } from '@/shared/contracts/org-membership.ts';
import { useWizard, WizardDialog } from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { keyPresets } from './key-access.ts';
import { KeyDisclosure } from './key-disclosure.tsx';
import { expiresAt } from './key-expiry.ts';
import { KeyReview } from './key-review.tsx';
import { type ApiKey, useCreateKey } from './queries.ts';
import type { SCOPES } from './scope-rows.tsx';
import { StepAccess } from './step-access.tsx';
import { StepBasics } from './step-basics.tsx';
import { StepLimits } from './step-limits.tsx';
import { FIELD_STEP, HINTS, keySummaries, STEPS, useKeyForm } from './use-key-form.ts';

export interface CreateKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  principal: string;
  orgId: string | null;
  orgName: string;
  capabilities: readonly OrgCapability[] | null;
  developerOrg: boolean;
  idp?: boolean;
}

export function CreateKeyDialog({
  open,
  onOpenChange,
  principal,
  orgId,
  orgName,
  capabilities,
  developerOrg,
  idp = true,
}: CreateKeyDialogProps) {
  const create = useCreateKey(principal);
  const form = useKeyForm(open, orgId, capabilities, developerOrg, idp);
  const [created, setCreated] = useState<ApiKey & { secret: string }>();
  const zone = useOrgTimeZone(orgId ?? undefined);
  const { preset } = keyPresets(form, orgId, capabilities, developerOrg);
  const summaries = keySummaries(form, zone, preset?.label);
  // A revealed secret never outlives its org: switching org drops it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the org id is the trigger
  useEffect(() => {
    setCreated(undefined);
    create.reset();
  }, [orgId]);
  const w = useWizard({
    open,
    steps: STEPS.map((s) => ({ ...s, summary: summaries[s.id] })),
    errors: form.errors,
    hints: form.onPlatform && !idp ? { ...HINTS, access: 'Sign in with Polaris ID.' } : HINTS,
    fieldStep: FIELD_STEP,
    onFinish: async () =>
      setCreated(
        await create.mutateAsync({
          name: form.name.trim(),
          orgId,
          scopes: form.role ? [] : (form.scopes as (typeof SCOPES)[number][]),
          ...(form.role ? { roles: [form.role] } : {}),
          ...(orgId !== null ? { kind: form.kind } : {}),
          ...(form.onPlatform ? { kind: 'platform' as const } : {}),
          ...(form.ipAllow.length ? { ipAllow: form.ipAllow } : {}),
          ...(form.scansWrite ? { terminalIds: form.terminalIds } : {}),
          ...(orgId !== null && form.rate !== 'default'
            ? { rateTier: form.rate as (typeof API_KEY_RATE_TIERS)[number] }
            : {}),
          mode: form.keyMode,
          expiresAt: expiresAt(form.expiry, form.cap?.maxDays),
        }),
      ),
  });
  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New API key"
      wizard={w}
      dirty={form.dirty}
      finishLabel="Create key"
      busy={create.isPending}
      onClose={() => {
        form.reset();
        setCreated(undefined);
        create.reset();
      }}
      result={
        created
          ? {
              title: 'Copy your key',
              icon: <KeyRound aria-hidden />,
              kind: 'reveal',
              body: (
                <KeyDisclosure
                  created={created}
                  principal={principal}
                  orgName={orgId === null ? undefined : orgName}
                />
              ),
              onDone: () => onOpenChange(false),
            }
          : undefined
      }
    >
      {w.id === 'basics' ? (
        <StepBasics form={form} orgId={orgId} orgName={orgName} errors={w.errors} />
      ) : null}
      {w.id === 'access' ? (
        <StepAccess
          form={form}
          orgId={orgId}
          capabilities={capabilities}
          developerOrg={developerOrg}
          errors={w.errors}
        />
      ) : null}
      {w.id === 'limits' ? <StepLimits form={form} orgId={orgId} errors={w.errors} /> : null}
      {w.id === 'review' ? (
        <KeyReview form={form} orgId={orgId} orgName={orgName} onEdit={w.go} />
      ) : null}
    </WizardDialog>
  );
}
