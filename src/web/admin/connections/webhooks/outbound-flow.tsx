import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Lock, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import type {
  WebhookEndpointCreatedSchema,
  WebhookEndpointDto,
} from '@/shared/contracts/webhooks.ts';
import { ApiError, isApiError } from '../../../lib/errors.ts';
import { pluralize } from '../../../lib/format.ts';
import {
  ConfirmDialog,
  PageHeader,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  useWizard,
  WizardFrame,
} from '../../../ui/index.ts';
import { type SendResult, useRotateSecret } from '../../../ui/webhook-setup/index.ts';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { useAdminTemplateChoices } from './admin-templates.ts';
import {
  useEndpointActions,
  useEndpointQuota,
  useOutboundSetup,
  useSecretCalls,
  useValidateEndpoint,
} from './api.ts';
import { checkForm, draftOf, emptyForm, type FormState, formOf } from './form-state.ts';
import { endpointHost } from './health.ts';
import { OutboundEvents } from './outbound-events.tsx';
import { type OutboundStepId, outboundRail } from './outbound-rail.ts';
import { comeBack, returnTarget } from './outbound-return.ts';
import { OutboundServer } from './outbound-reveal.tsx';
import { OutboundStepWhere, outboundSections } from './outbound-steps.tsx';

type Created = z.infer<typeof WebhookEndpointCreatedSchema>;

/** A refused URL says why: save-time checks name the reason (host not allowed, not found). */
const urlProblem = (error: unknown) =>
  isApiError(error) && error.status === 422 && error.code === 'UNSAFE_URL'
    ? error.message
    : undefined;

const only = (fields: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Record<
    string,
    string
  >;

/** The one place an outbound endpoint is set up: the Connections wizard's "Send to your server" path. */
export function OutboundFlow({
  orgId,
  canManage,
  sandbox = false,
  returnTo,
  onBackToPicker,
  onAnother,
  resume,
}: {
  orgId: string;
  canManage: boolean;
  /** A sandbox counts endpoints against its plan. */
  sandbox?: boolean;
  returnTo?: string | undefined;
  /** Back from the first step: the picker, in Live (a Test org has no picker). */
  onBackToPicker?: (() => void) | undefined;
  /** Finish: start a new setup. */
  onAnother: () => void;
  /** An endpoint that exists: your server's side only (its secret was shown once, at Create). */
  resume?: WebhookEndpointDto | undefined;
}) {
  const navigate = useNavigate();
  const { create, rotate: rotateCall } = useSecretCalls();
  const validate = useValidateEndpoint();
  const guide = useOutboundSetup(orgId);
  const quota = useEndpointQuota(orgId, sandbox);
  const zone = useOrgTimeZone(orgId);
  const full = !resume && quota !== null && quota.limit !== null && quota.used >= quota.limit;
  const [form, setForm] = useState<FormState>(() => (resume ? formOf(resume) : emptyForm()));
  const [serverUrl, setServerUrl] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [created, setCreated] = useState<Created | undefined>(
    resume ? { endpoint: resume, secret: '' } : undefined,
  );
  const [tested, setTested] = useState<SendResult>();
  const [leaving, setLeaving] = useState(false);
  const templates = useAdminTemplateChoices(orgId, form.templateMode === 'selected');
  const found = checkForm(form);
  const host = endpointHost({ url: form.url.trim(), urlMasked: form.url.trim() });
  const { test } = useEndpointActions(created?.endpoint.id ?? '');
  const guard = useUnsavedChangesGuard(!created && form.url !== '');
  const rotate = useRotateSecret((hours) => rotateCall(created?.endpoint.id ?? '', hours));
  const resetRotation = useRef(rotate.reset);
  resetRotation.current = rotate.reset;

  // The secret lives in this state only: it goes when the wizard unmounts or the org changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: orgId is the trigger
  useEffect(
    () => () => {
      setCreated((c) => (resume || !c ? c && { ...c, secret: '' } : undefined));
      setTested(undefined);
      resetRotation.current();
    },
    [orgId],
  );

  const wizard = useWizard<OutboundStepId>({
    steps: outboundRail({
      where: form.url.trim() ? host : undefined,
      events: pluralize(form.eventTypes.length, 'event'),
    }),
    errors: {
      where: only({
        url: serverUrl ?? found.url,
        limit: full ? 'Endpoint limit reached.' : undefined,
        access: canManage ? undefined : 'Needs integrations access.',
      }),
      events: only({ eventTypes: found.eventTypes, templateIds: found.templateIds }),
      review: only({ access: canManage ? undefined : 'Needs integrations access.' }),
    },
    hints: {
      where: !canManage
        ? 'Needs integrations access.'
        : full
          ? 'Endpoint limit reached.'
          : undefined,
      review: 'Needs integrations access.',
    },
    fieldStep: { url: 'where', eventTypes: 'events', templateIds: 'events' },
    onFinish: async () => {
      try {
        setCreated(await create({ ...draftOf(form), orgId }));
      } catch (error) {
        const why = urlProblem(error);
        if (why && isApiError(error))
          throw new ApiError({
            status: 422,
            code: error.code,
            detail: why,
            fields: { url: why },
          });
        throw error;
      }
    },
  });

  const patch = (p: Partial<FormState>) => {
    setForm((f) => ({ ...f, ...p }));
    if (p.url !== undefined) setServerUrl(undefined);
  };

  /** The dry run on blur: the same static and DNS checks as save, nothing written. */
  async function dryRun() {
    if (found.url) return;
    setChecking(true);
    try {
      await validate({ ...draftOf(form), orgId });
      setServerUrl(undefined);
    } catch (error) {
      setServerUrl(urlProblem(error));
    } finally {
      setChecking(false);
    }
  }

  function open() {
    const next = created?.endpoint;
    const back = returnTarget(returnTo);
    if (back && next) {
      window.location.assign(comeBack(back, next.id));
      return;
    }
    void navigate(
      next
        ? {
            to: '/admin/connections/webhooks/$endpointId',
            params: { endpointId: next.id },
            replace: true,
          }
        : { to: '/admin/connections', search: { tab: 'webhooks' }, replace: true },
    );
  }

  const sendTest = async () => test.mutateAsync();
  const server = created ? (
    <OutboundServer
      endpointId={created.endpoint.id}
      url={created.endpoint.url ?? form.url.trim()}
      host={host}
      secret={created.secret || undefined}
      guide={guide.data}
      canManage={canManage}
      zone={zone}
      rotate={rotate}
      sendTest={sendTest}
      onTested={setTested}
    />
  ) : null;

  if (resume)
    return (
      <>
        <PageHeader
          title="Set up your server"
          breadcrumbs={[
            { label: 'Connections', to: '/admin/connections', search: { tab: 'webhooks' } },
            { label: endpointHost(resume) },
          ]}
        />
        {server}
      </>
    );

  const errors = { ...wizard.errors, ...(serverUrl ? { url: serverUrl } : {}) };
  return (
    <>
      <WizardFrame
        title="Send to your server"
        wizard={wizard}
        finishLabel="Add endpoint"
        busy={wizard.finishing}
        onCancel={() => (created ? setLeaving(true) : open())}
        barMenu={
          onBackToPicker
            ? [{ label: 'Change type', icon: ArrowLeft, onSelect: onBackToPicker }]
            : undefined
        }
        review={{
          step: 'review',
          sections: outboundSections(form),
          onEdit: wizard.go,
          consequences: [
            { icon: Send, text: `Events start sending to ${host}.` },
            { icon: Lock, text: 'The signing secret is shown once.' },
          ],
        }}
        result={
          created
            ? {
                kind: 'reveal',
                title: tested ? 'Webhook ready' : 'Copy your signing secret',
                line: tested
                  ? `${host} · ${pluralize(created.endpoint.eventTypes.length, 'event')}`
                  : undefined,
                next: tested
                  ? [
                      { title: 'Events send', line: 'Once your server answers the challenge' },
                      { title: 'Failures retry', line: 'For 24 hours; see Deliveries' },
                    ]
                  : undefined,
                body: server,
                doneLabel: tested ? 'Done' : 'Finish later',
                onDone: open,
                secondary: tested ? { label: 'Add another', onSelect: onAnother } : undefined,
              }
            : undefined
        }
      >
        {wizard.id === 'where' ? (
          <OutboundStepWhere
            quota={quota}
            form={form}
            onChange={patch}
            errors={errors}
            checking={checking}
            onUrlBlur={() => void dryRun()}
          />
        ) : null}
        {wizard.id === 'events' ? (
          <OutboundEvents
            form={form}
            onChange={patch}
            errors={wizard.errors}
            templates={templates}
          />
        ) : null}
      </WizardFrame>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title="Leave setup?"
        description="The endpoint stays. Test it from its page."
        confirmLabel="Leave"
        cancelLabel="Keep setting up"
        onConfirm={open}
      />
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}
