import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleSlash, MailPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ORG_BOUND_PRESETS } from '@/shared/contracts/orgs.ts';
import { PlatformInvitationCreatedSchema } from '@/shared/contracts/platform-invitations.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { api } from '@/web/lib/api.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { toast, useWizard, WizardDialog, WizardReview } from '@/web/ui/index.ts';
import { useIdpStatus } from '../../idp/status-queries.ts';
import { usePresets } from '../../orgs/features/preset-queries.ts';
import { useOrgNames } from '../../orgs/queries.ts';
import { maskEmail } from './invite-steps.ts';
import { useOfferedPlanIds } from './offered-plans.ts';
import { useOrgSeats } from './org-seats.ts';
import { OrgRowView } from './org-step.tsx';
import { needsOrg, provisionBody, provisionErrors, useProvisionDraft } from './provision-draft.ts';
import { provisionError } from './provision-errors.ts';
import { reviewSections } from './provision-review.ts';
import { ALL_ROLES } from './provision-roles.ts';
import { clearStash, stashDraft, stashedDraft } from './provision-stash.ts';
import { AccessStep, PersonStep } from './provision-steps.tsx';

/** The one New user wizard: Person, Access, Organizations (with Console Access), Review. */
export function NewUserWizard({
  open,
  onOpenChange,
  org,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The organization the wizard is fixed to (its Members page). */
  org?: { id: string; name: string };
  title?: string;
}) {
  const { draft: d, patch, setRole, patchRow, reset, setNewName } = useProvisionDraft(org);
  const client = useQueryClient();
  const status = useIdpStatus();
  const dry = status.data?.mode === 'dry_run';
  const orgName = useOrgNames();
  const presets = usePresets();
  const offered = useOfferedPlanIds();
  const plans = (presets.data?.presets ?? []).filter(
    (p) =>
      offered.data?.includes(p.preset) &&
      !(ORG_BOUND_PRESETS as readonly string[]).includes(p.preset),
  );
  const row = d.orgs[0];
  const firstPlan = plans[0]?.preset;
  const rowPreset = row?.preset;
  // The default plan may not be one a new org can start on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the offered list or the pick changes.
  useEffect(() => {
    if (firstPlan && rowPreset && !plans.some((p) => p.preset === rowPreset)) {
      patchRow(0, { preset: plans.find((p) => p.preset === 'standard')?.preset ?? firstPlan });
    }
  }, [firstPlan, rowPreset]);
  const seats = useOrgSeats(row?.orgId, needsOrg(d) && row?.mode === 'existing');
  const [sent, setSent] = useState<{ email: string }>();
  // Back from a step-up: the stored draft reopens the wizard at Review.
  const resume = useRef(stashedDraft() !== undefined);
  // One key per distinct request: a retry of the same body replays, a changed one is a new send.
  const key = useRef<{ body: string; id: string } | undefined>(undefined);
  const errors = provisionErrors(d, seats, presets.isPending || offered.isPending);
  const picked = ALL_ROLES.filter((r) => d.roles[r.key]);

  const w = useWizard({
    open,
    steps: [
      {
        id: 'person',
        title: COPY.steps.person,
        heading: COPY.headings.person,
        summary: d.email.trim() || undefined,
      },
      {
        id: 'access',
        title: COPY.steps.access,
        heading: COPY.headings.access,
        summary: picked.map((r) => r.name.replace(' Access', '')).join(', ') || undefined,
      },
      {
        id: 'org',
        title: COPY.steps.org,
        heading: COPY.headings.org,
        skip: !needsOrg(d),
        summary: row?.mode === 'new' ? row.newName.trim() || undefined : orgLabel(),
      },
      { id: 'review', title: COPY.steps.review, heading: 'Check and send' },
    ],
    errors: { ...errors, review: dry ? { dry: COPY.dryRun } : {} },
    // The reason shows on the field, not in the footer.
    hints: { person: '', access: '', org: '', review: '' },
    fieldStep: {
      email: 'person',
      name: 'person',
      developer: 'access',
      personal: 'access',
      orgId: 'org',
      roles: 'org',
      slug: 'org',
      'org.orgId': 'org',
      'org.roles': 'org',
      'org.name': 'org',
      'org.slug': 'org',
      'org.preset': 'org',
    },
    onFinish: send,
  });
  async function send(): Promise<void> {
    const body = provisionBody(d);
    const text = JSON.stringify(body);
    if (key.current?.body !== text) key.current = { body: text, id: crypto.randomUUID() };
    try {
      const made = await api.post(
        '/api/v1/platform/invitations',
        PlatformInvitationCreatedSchema,
        body,
        { headers: { 'Idempotency-Key': key.current.id } },
      );
      clearStash();
      void client.invalidateQueries({ queryKey: ['users', 'pending'] });
      if (made.org?.mode === 'new') void client.invalidateQueries({ queryKey: ['orgs'] });
      setSent({ email: d.email.trim() });
    } catch (cause) {
      if (!isStepUp(cause)) throw provisionError(cause);
      // The draft is kept for a full-page sign-in; a window leaves the wizard as it is at Review.
      stashDraft(d);
      requestStepUp({
        label: COPY.stepUp.label,
        retry: {
          label: COPY.stepUp.retry,
          run: () => send().catch((e) => toast.error(provisionError(e), COPY.couldNotSend)),
        },
      });
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on return from the step-up.
  useEffect(() => {
    if (resume.current) onOpenChange(true);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: jump once as the dialog opens.
  useEffect(() => {
    if (!open || !resume.current) return;
    resume.current = false;
    clearStash();
    w.jump('review');
  }, [open]);
  const dirty = d.email !== '' || d.name !== '' || picked.length > 0 || (row?.newName ?? '') !== '';

  function orgLabel(): string | undefined {
    if (!row?.orgId) return undefined;
    return row.orgLabel ?? orgName(row.orgId);
  }

  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title ?? COPY.title}
      wizard={w}
      dirty={dirty}
      finishLabel="Send invitation"
      onClose={() => {
        clearStash();
        reset();
        setSent(undefined);
        key.current = undefined;
      }}
      result={
        sent
          ? {
              title: COPY.done,
              icon: <MailPlus aria-hidden />,
              line: `Sent to ${maskEmail(sent.email)}. Expires in ${COPY.expires}.`,
              onDone: () => onOpenChange(false),
              body: (
                <Link
                  to="/admin/platform/users"
                  search={{ view: 'pending' }}
                  onClick={() => onOpenChange(false)}
                  className="text-sm text-accent-fg"
                >
                  {COPY.pendingLink}
                </Link>
              ),
            }
          : undefined
      }
    >
      {w.id === 'person' ? (
        <PersonStep
          d={d}
          patch={patch}
          errors={w.errors}
          clear={w.clearServer}
          onNavigate={() => onOpenChange(false)}
        />
      ) : null}
      {w.id === 'access' ? <AccessStep d={d} errors={w.errors} onRole={setRole} /> : null}
      {w.id === 'org' && row ? (
        <OrgRowView
          row={row}
          errors={w.errors}
          clear={w.clearServer}
          patch={(next) => patchRow(0, next)}
          setNewName={(name) => setNewName(0, name)}
          seats={seats}
          plans={plans}
          plansPending={presets.isPending || offered.isPending}
          locked={Boolean(org)}
        />
      ) : null}
      {w.id === 'review' ? (
        <WizardReview
          onEdit={w.go}
          consequences={dry ? [{ icon: CircleSlash, text: COPY.dryRun }] : undefined}
          sections={reviewSections({
            d,
            picked,
            orgName: orgLabel(),
            plan:
              row?.mode === 'new' ? plans.find((p) => p.preset === row.preset)?.label : seats.plan,
            dry,
          })}
        />
      ) : null}
    </WizardDialog>
  );
}
