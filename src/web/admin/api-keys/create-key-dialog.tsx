import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import type { API_KEY_RATE_TIERS } from '@/shared/contracts/api-keys.ts';
import type { OrgCapability } from '@/shared/contracts/org-membership.ts';
import { useWizard, WizardDialog } from '@/web/ui/index.ts';
import { KeyDisclosure } from './key-disclosure.tsx';
import { keyReach } from './key-kind-fields.ts';
import { KeyReview } from './key-review.tsx';
import { type ApiKey, useCreateKey } from './queries.ts';
import type { SCOPES } from './scope-rows.tsx';
import { StepAccess } from './step-access.tsx';
import { StepBasics } from './step-basics.tsx';
import { StepLimits } from './step-limits.tsx';
import { FIELD_STEP, HINTS, keySummaries, STEPS, useKeyForm } from './use-key-form.ts';

const DAY = 86_400_000;
/** A capped key stays a minute inside the cap, so a clock a little ahead of the server's still passes. */
const expiresAt = (days: string, cap?: number) => {
  const now = Date.now();
  const at = now + Number(days) * DAY;
  return cap === undefined ? at : Math.min(at, now + cap * DAY - 60_000);
};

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
  const summaries = keySummaries(form);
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
          expiresAt: form.expiry === 'never' ? null : expiresAt(form.expiry, form.cap?.maxDays),
        }),
      ),
  });
  const organization =
    created?.orgId === null
      ? keyReach(created)
      : created?.orgId === orgId
        ? orgName
        : created?.orgId;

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
                  organization={organization ?? ''}
                  onDone={() => onOpenChange(false)}
                />
              ),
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
