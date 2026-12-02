import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MailPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PlatformInvitationCreatedSchema } from '@/shared/contracts/platform-invitations.ts';
import { IDP_COPY } from '@/shared/copy/idp.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { api } from '@/web/lib/api.ts';
import { isStepUp } from '@/web/lib/step-up.ts';
import { useWizard, WizardDialog, WizardReview } from '@/web/ui/index.ts';
import { useIdpStatus } from '../../idp/status-queries.ts';
import { ROLE_LABELS } from '../../orgs/org-roles.ts';
import { useOrgNames } from '../../orgs/queries.ts';
import { maskEmail } from './invite-steps.ts';
import {
  hasOrg,
  personalOn,
  provisionBody,
  provisionErrors,
  useProvisionDraft,
} from './provision-draft.ts';
import { provisionError } from './provision-errors.ts';
import { clearStash, stashDraft, stashedDraft } from './provision-stash.ts';
import { AccessStep, OrgStep, PersonStep } from './provision-steps.tsx';

/** The one New user wizard: a platform invitation with its access, groups and organization. */
export function NewUserWizard({
  open,
  onOpenChange,
  org,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The organization to preselect (its Members page). */
  org?: { id: string; name: string };
}) {
  const { draft: d, patch, reset, setNewName } = useProvisionDraft(org);
  const client = useQueryClient();
  const status = useIdpStatus();
  const dry = status.data?.mode === 'dry_run';
  const orgName = useOrgNames();
  const [sent, setSent] = useState<{ email: string }>();
  // Back from a step-up: the stored draft reopens the wizard at Review.
  const resume = useRef(stashedDraft() !== undefined);
  // One key per distinct request: a retry of the same body replays, a changed one is a new send.
  const key = useRef<{ body: string; id: string } | undefined>(undefined);
  const errors = provisionErrors(d);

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
        summary: accessSummary(d) || undefined,
      },
      {
        id: 'org',
        title: COPY.steps.org,
        heading: COPY.headings.org,
        summary: orgSummary(d, orgName),
      },
      { id: 'review', title: COPY.steps.review, heading: 'Check and send' },
    ],
    errors: { ...errors, review: dry ? { dry: COPY.dryRun } : {} },
    hints: {
      person: 'Enter an email.',
      access: 'Fix the groups.',
      org: 'Choose access or an organization.',
      review: COPY.dryRun,
    },
    fieldStep: {
      email: 'person',
      name: 'person',
      groups: 'access',
      developer: 'access',
      support: 'access',
      personal: 'access',
      orgId: 'org',
      roles: 'org',
      slug: 'org',
      none: 'org',
      'org.orgId': 'org',
      'org.roles': 'org',
      'org.name': 'org',
      'org.slug': 'org',
      'org.preset': 'org',
    },
    onFinish: async () => {
      const body = provisionBody(d);
      const text = JSON.stringify(body);
      if (key.current?.body !== text) key.current = { body: text, id: crypto.randomUUID() };
      try {
        const made = await api.post(
          '/api/v1/platform/invitations',
          PlatformInvitationCreatedSchema,
          body,
          {
            headers: { 'Idempotency-Key': key.current.id },
          },
        );
        clearStash();
        void client.invalidateQueries({ queryKey: ['users', 'pending'] });
        if (made.org?.mode === 'new') void client.invalidateQueries({ queryKey: ['orgs'] });
        setSent({ email: d.email.trim() });
      } catch (cause) {
        if (isStepUp(cause)) stashDraft(d);
        throw provisionError(cause);
      }
    },
  });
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
  const dirty =
    d.email !== '' ||
    d.name !== '' ||
    d.developer ||
    d.support ||
    d.groups.length > 0 ||
    d.newName !== '';

  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title={COPY.title}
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
      {w.id === 'access' ? (
        <AccessStep d={d} patch={patch} errors={w.errors} clear={w.clearServer} />
      ) : null}
      {w.id === 'org' ? (
        <OrgStep
          d={d}
          patch={patch}
          errors={w.errors}
          clear={w.clearServer}
          setNewName={setNewName}
        />
      ) : null}
      {w.id === 'review' ? (
        <WizardReview
          onEdit={w.go}
          sections={[
            {
              id: 'person',
              title: COPY.steps.person,
              items: [
                { label: 'Email', value: d.email.trim() },
                ...(d.name.trim() ? [{ label: 'Name', value: d.name.trim() }] : []),
              ],
            },
            {
              id: 'access',
              title: COPY.steps.access,
              items: [{ label: 'Access', value: accessSummary(d) || 'None' }],
            },
            {
              id: 'org',
              title: COPY.steps.org,
              items: [{ label: 'Organization', value: orgSummary(d, orgName) ?? 'None' }],
            },
            {
              id: 'review',
              title: 'Send',
              edit: false,
              items: [
                { label: 'Expires', value: COPY.expires },
                { label: 'Polaris ID', value: dry ? 'Dry run' : 'Live' },
              ],
            },
          ]}
        />
      ) : null}
    </WizardDialog>
  );
}

function accessSummary(d: ReturnType<typeof useProvisionDraft>['draft']): string {
  return [
    ...(d.developer ? [IDP_COPY.role.developer] : []),
    ...(d.support ? [IDP_COPY.role.support] : []),
    ...(personalOn(d) ? [IDP_COPY.role.personal] : []),
    ...(d.groups.length
      ? [`${d.groups.length} ${d.groups.length === 1 ? 'group' : 'groups'}`]
      : []),
  ].join(', ');
}

function orgSummary(
  d: ReturnType<typeof useProvisionDraft>['draft'],
  orgName: (id: string | null) => string,
): string | undefined {
  if (!hasOrg(d)) return undefined;
  if (d.orgMode === 'new') return d.newName.trim() ? `New: ${d.newName.trim()}` : 'New';
  const roles = d.roles.map((r) => ROLE_LABELS[r]).join(', ');
  const name = d.orgId ? (d.orgLabel ?? orgName(d.orgId)) : undefined;
  return name ? `${name}${roles ? `: ${roles}` : ''}` : undefined;
}
