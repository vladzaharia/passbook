import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, SkipForward } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import type { z } from 'zod';
import type {
  WebhookEndpointCreatedSchema,
  WebhookEndpointDto,
} from '@/shared/contracts/webhooks.ts';
import { isApiError } from '../../../lib/errors.ts';
import {
  ConfirmDialog,
  toast,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  useWizard,
  WizardFrame,
} from '../../../ui/index.ts';
import {
  HeldSecret,
  LiveCheck,
  type SendResult,
  useRotateSecret,
} from '../../../ui/webhook-setup/index.ts';
import type { WizardStepDef } from '../../../ui/wizard/wizard-types.ts';
import { WizardCrumbs } from '../wizard-page.tsx';
import { useAdminTemplateChoices } from './admin-templates.ts';
import {
  useEndpointActions,
  useEndpointQuota,
  useOutboundSetup,
  useSecretCalls,
  useValidateEndpoint,
} from './api.ts';
import {
  checkForm,
  draftOf,
  emptyForm,
  type FormErrors,
  type FormState,
  formOf,
} from './form-state.ts';
import { endpointHost } from './health.ts';
import { type OutboundStepId, outboundRail, SERVER_PHASE } from './outbound-rail.ts';
import { comeBack, returnTarget } from './outbound-return.ts';
import { OutboundVerifyStep, outboundResult } from './outbound-server.tsx';
import { OutboundStepEvents, OutboundStepWhere, outboundSections } from './outbound-steps.tsx';

type Created = z.infer<typeof WebhookEndpointCreatedSchema>;

/** A refused URL says why: save-time checks name the reason (host not allowed, not found). */
const urlProblem = (error: unknown) =>
  isApiError(error) && error.status === 422 ? error.message : undefined;

const defined = (found: FormErrors): Record<string, string> =>
  Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) as Record<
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
  /** An endpoint that exists: open at Verify (its secret was shown once, at Create). */
  resume?: WebhookEndpointDto | undefined;
}) {
  const navigate = useNavigate();
  const { create, rotate: rotateCall } = useSecretCalls();
  const validate = useValidateEndpoint();
  const guide = useOutboundSetup(orgId);
  const quota = useEndpointQuota(orgId, sandbox);
  const full = !resume && quota !== null && quota.limit !== null && quota.used >= quota.limit;
  const [form, setForm] = useState<FormState>(() => (resume ? formOf(resume) : emptyForm()));
  const [serverUrl, setServerUrl] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [created, setCreated] = useState<Created | undefined>(
    resume ? { endpoint: resume, secret: '' } : undefined,
  );
  const [saved, setSaved] = useState(Boolean(resume));
  const [delivered, setDelivered] = useState<SendResult>();
  const [finished, setFinished] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const templates = useAdminTemplateChoices(orgId, form.templateMode === 'selected');
  const found = checkForm(form);
  const host = endpointHost({ url: form.url.trim(), urlMasked: form.url.trim() });
  const endpointId = created?.endpoint.id;
  const { test } = useEndpointActions(endpointId ?? '');
  const guard = useUnsavedChangesGuard(!created && form.url !== '');
  const rotate = useRotateSecret((hours) => rotateCall(created?.endpoint.id ?? '', hours));

  /** What blocks a step: the form's problems, and the server's refusal of the URL. */
  const problems = (key: 'where' | 'events'): FormErrors => ({
    ...(key === 'where'
      ? { url: serverUrl ?? found.url }
      : { eventTypes: found.eventTypes, templateIds: found.templateIds }),
  });
  const whereHint = !canManage
    ? 'Needs integrations access.'
    : full
      ? 'Endpoint limit reached.'
      : undefined;
  const wizard = useWizard<OutboundStepId>({
    steps: outboundRail({
      locked: Boolean(created),
      resumed: Boolean(resume),
      summaries: { where: form.url.trim() ? host : undefined },
    }).filter((_, i) => created || i < SERVER_PHASE) as WizardStepDef<OutboundStepId>[],
    errors: {
      where: { ...defined(problems('where')), ...(whereHint ? { access: whereHint } : {}) },
      events: defined(problems('events')),
      secret: saved ? {} : { saved: 'Confirm you saved it.' },
      test: delivered ? {} : { sent: 'Send a test first.' },
    },
    hints: {
      ...(whereHint ? { where: whereHint } : {}),
      secret: 'Confirm you saved it.',
      test: 'Send a test first.',
    },
    fieldStep: {},
    lockedBefore: created ? (resume ? 'verify' : 'secret') : undefined,
    lockedReason: 'Change this on the endpoint.',
    onFinish: () => (created ? setFinished(true) : createEndpoint()),
  });
  const id = wizard.id;
  /** Client problems wait for a press on Next; the server's refusal of the URL shows at once. */
  const attempted = Object.keys(wizard.errors).length > 0;
  const shown = (key: 'where' | 'events'): FormErrors =>
    attempted || (key === 'where' && serverUrl) ? problems(key) : {};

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

  async function createEndpoint() {
    try {
      setCreated(await create({ ...draftOf(form), orgId }));
    } catch (error) {
      const why = urlProblem(error);
      if (why) {
        setServerUrl(why);
        wizard.go('where');
      } else toast.error(error, 'Could not add the endpoint');
    }
  }

  // Created: the first phase is locked and the wizard moves on to the server's side.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the endpoint appears
  useLayoutEffect(() => {
    if (created && !resume) wizard.jump('secret');
  }, [created]);

  function open(endpoint?: WebhookEndpointDto) {
    const next = endpoint ?? created?.endpoint;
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

  const sendTest = async () => {
    const result = await test.mutateAsync();
    if (result.ok) setDelivered(result);
    return result;
  };
  const secret = created?.secret ?? '';
  const title = resume ? 'Set up your server' : 'New connection';
  const crumbs = [
    { label: 'Connections', to: '/admin/connections', search: { tab: 'webhooks' } },
    { label: resume ? endpointHost(resume) : 'New' },
  ];
  const server = id === 'secret' || id === 'verify' || id === 'test';
  const barMenu =
    id === 'test' && !delivered
      ? [{ label: 'Skip for now', icon: SkipForward, onSelect: () => open() }]
      : id === 'where' && !created && onBackToPicker
        ? [{ label: 'Change source', icon: ArrowLeft, onSelect: onBackToPicker }]
        : undefined;
  return (
    <>
      <WizardCrumbs title={title} crumbs={crumbs} />
      <WizardFrame
        title={title}
        wizard={wizard}
        finishLabel={id === 'review' ? 'Add endpoint' : 'Done'}
        review={{ step: 'review', sections: outboundSections(form), onEdit: wizard.go }}
        result={
          finished && created && delivered
            ? outboundResult({
                host,
                result: delivered,
                events: created.endpoint.eventTypes.length,
                onOpen: () => open(),
                onAnother,
              })
            : undefined
        }
        barMenu={barMenu}
        onCancel={() => (created ? setLeaving(true) : open())}
      >
        {id === 'where' ? (
          <OutboundStepWhere
            quota={quota}
            form={form}
            onChange={patch}
            errors={shown('where')}
            checking={checking}
            onUrlBlur={() => void dryRun()}
          />
        ) : null}
        {id === 'events' ? (
          <OutboundStepEvents
            form={form}
            onChange={patch}
            errors={shown('events')}
            templates={templates}
          />
        ) : null}
        {server && created ? (
          <>
            {id === 'secret' ? (
              <HeldSecret
                held={secret}
                saved={saved}
                onSaved={setSaved}
                rotate={rotate}
                onRotated={() => rotate.reset()}
              />
            ) : null}
            {id === 'verify' ? (
              <OutboundVerifyStep
                guide={guide.data}
                endpointId={created.endpoint.id}
                url={created.endpoint.url ?? form.url.trim()}
                events={created.endpoint.eventTypes.length}
                copied={resume ? undefined : saved}
                rotate={resume ? rotate : undefined}
                onRotated={() => rotate.reset()}
              />
            ) : null}
            {id === 'test' ? (
              <div className="flex max-w-xl min-w-0 flex-col gap-4">
                <LiveCheck
                  mode="send"
                  host={host}
                  canSend={canManage}
                  title={false}
                  send={sendTest}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </WizardFrame>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title="Leave setup?"
        description="The endpoint stays. Test it from its page."
        confirmLabel="Leave"
        cancelLabel="Keep setting up"
        onConfirm={() => open()}
      />
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}
