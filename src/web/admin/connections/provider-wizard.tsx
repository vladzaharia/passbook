import { useNavigate } from '@tanstack/react-router';
import { Link2, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { z } from 'zod';
import type { ConnectionSetup } from '@/shared/contracts/connection-setup.ts';
import type { ConnectionDetailSchema } from '@/shared/contracts/connections.ts';
import { formatTime } from '../../lib/format.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { ErrorLine } from '../../ui/error-line.tsx';
import { Breadcrumbs, ConfirmDialog, toast, useWizard, WizardFrame } from '../../ui/index.ts';
import { type InstructionStep, Instructions } from '../../ui/instructions/instructions.tsx';
import { useRotateSecret } from '../../ui/webhook-setup/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { useTemplate } from '../templates/api.ts';
import { useConnectionActions } from './api.ts';
import {
  type CreateStepId,
  passbookSteps,
  providerGroup,
  providerOrder,
  providerSteps,
} from './create-wizard-steps.ts';
import { MODE_LABEL } from './labels.ts';
import { AddGuide } from './provider-guide.tsx';
import { ProviderLive, ProviderPanel } from './provider-panel.tsx';
import { signingSecretError } from './recipe-copy.ts';
import { SecretStep } from './secret-step.tsx';
import { arrivalLoader, useNotIssued } from './setup-api.ts';
import { dropSecret, heldSecret } from './setup-handoff.ts';
import { generateSecret } from './webhook.tsx';

type Detail = z.infer<typeof ConnectionDetailSchema>;
type Overlap = 0 | 3600 | 86_400 | 604_800;

/** When passes issue after a delivery, as the tail of a sentence. */
function issuesLine(c: Pick<Detail, 'mode' | 'autoCreate' | 'autoEmail'>): string {
  if (!c.autoCreate) return 'New records do not create passes.';
  const when = c.mode === 'webhook' ? 'on each delivery' : 'on each delivery and each sync';
  return `New records create passes ${when}${c.autoEmail ? ' and email them' : ''}.`;
}

/**
 * The provider's side of a webhook: the first phase is done and locked (it is edited on the
 * connection); this one adds the webhook there, settles the secret and waits for a delivery.
 * Everything is read from the server, so the page resumes from any state.
 */
export function ProviderWizard({
  connection,
  setup,
  sourceLabel,
  openAt,
}: {
  connection: Detail;
  setup: ConnectionSetup;
  sourceLabel?: string | undefined;
  /** Open at the Secret step (a fix on the connection page sends people here). */
  openAt?: 'secret' | undefined;
}) {
  const navigate = useNavigate();
  const zone = useOrgTimeZone(connection.orgId);
  const actions = useConnectionActions(connection.id);
  const { membership } = useOrgScope();
  const { origin } = setup.secret;
  const provider = setup.provider.name;
  const [stored, setStored] = useState(false);
  const hasSecret = setup.values.hasSecret || stored;
  const [held, setHeld] = useState(() => heldSecret(connection.id));
  const [replacing, setReplacing] = useState(openAt === 'secret');
  const [saved, setSaved] = useState(false);
  const [pasted, setPasted] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [finished, setFinished] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const [verifiedAt, setVerifiedAt] = useState<number | undefined>(
    connection.firstVerifiedArrivalAt ?? undefined,
  );
  const verified = verifiedAt !== undefined;
  const pasteError = signingSecretError(setup.secret, pasted, provider);
  const needsPaste = origin === 'provider' && (!hasSecret || replacing);
  const holding = origin === 'passbook' && Boolean(held);
  const rotate = useRotateSecret(async (hours) => {
    const secret = generateSecret();
    await actions.update.mutateAsync({
      webhookSecret: secret,
      overlapSeconds: (hours * 3600) as Overlap,
    });
    return { secret };
  });
  const load = useMemo(() => arrivalLoader(connection.id), [connection.id]);
  const notIssued = useNotIssued(connection.id);
  const templateOrg = membership?.capabilities.includes('templates:read')
    ? connection.orgId
    : undefined;
  useTemplate(templateOrg ? (connection.defaultTemplateId ?? undefined) : undefined, templateOrg);

  const open = () =>
    void navigate({
      to: '/admin/connections/$connectionId',
      params: { connectionId: connection.id },
      replace: true,
    });

  const firstProvider = providerOrder(origin)[0] ?? 'add';
  const steps = [
    ...passbookSteps(
      {
        connector: sourceLabel,
        config: connection.name,
        lifecycle: MODE_LABEL[connection.mode],
      },
      {},
      'In PassBook',
    ),
    ...providerSteps({
      provider,
      origin,
      summaries: {
        add: 'Added',
        secret: 'Set',
        test: verifiedAt === undefined ? undefined : `Seen · ${formatTime(verifiedAt, zone)}`,
      },
    }),
  ];
  const errors: Partial<Record<CreateStepId, Record<string, string | undefined>>> = {
    secret: {
      secret: needsPaste ? 'Save the secret.' : undefined,
      copy: holding && !saved ? 'Copy the secret.' : undefined,
    },
    test: { wait: verified ? undefined : 'Waiting for a delivery.' },
  };
  const w = useWizard<CreateStepId>({
    steps,
    errors,
    hints: { secret: 'Settle the secret.', test: 'Waiting for a delivery.' },
    fieldStep: {},
    lockedBefore: firstProvider,
    lockedReason: 'Change this on the connection.',
    onFinish: () => setFinished(true),
  });
  // Resumes where the server left off: Secret for a fix, Test once the secret is set.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
  useEffect(() => {
    if (openAt === 'secret') w.jump('secret');
    else if (!held && hasSecret) w.jump('test');
  }, []);
  // PassBook's own secret is shown once: it goes when the step is left.
  const wasOn = useRef(w.id);
  useEffect(() => {
    if (wasOn.current === 'secret' && w.id !== 'secret' && holding && saved) {
      dropSecret(connection.id);
      setHeld(undefined);
      setSaved(false);
    }
    wasOn.current = w.id;
  }, [w.id, holding, saved, connection.id]);

  const goSecret = () => {
    setReplacing(true);
    w.jump('secret');
  };
  async function savePasted(): Promise<void> {
    if (pasteError || !pasted.trim()) return;
    try {
      await actions.update.mutateAsync({ webhookSecret: pasted.trim() });
      setPasted('');
      setStored(true);
      setReplacing(false);
    } catch (cause) {
      toast.error(cause, 'The secret was not saved');
    }
  }

  const live = () => (
    <ProviderLive
      setup={setup}
      connection={connection}
      load={load}
      zone={zone}
      notIssued={notIssued}
      onState={(s) => {
        setSeen((prev) =>
          s.seen.every((t) => prev.includes(t)) ? prev : [...new Set([...prev, ...s.seen])],
        );
        if (s.verified) setVerifiedAt((at) => at ?? s.verified?.receivedAt);
      }}
      actions={{
        replaceSecret: goSecret,
        goToSecret: goSecret,
        turnOnTestEvents: () =>
          actions.update.mutate(
            { config: { ...connection.config, acceptTestEvents: true } },
            { onSuccess: () => toast.success('Test events on') },
          ),
        openFailures: open,
      }}
    />
  );
  const place = providerGroup(provider);
  const secretStep: InstructionStep = {
    id: 'secret',
    title: origin === 'provider' ? 'Paste the secret' : 'Copy the secret',
    where: origin === 'provider' ? place : 'In PassBook',
    parts: [
      {
        t: 'node',
        node: (
          <SecretStep
            setup={setup}
            held={held}
            hasSecret={hasSecret}
            replacing={replacing}
            onReplace={() => setReplacing(true)}
            pasted={pasted}
            onPaste={setPasted}
            pasteError={pasteError}
            rotate={rotate}
            saved={saved}
            onSaved={setSaved}
            onRotated={() => {
              rotate.reset();
              w.next();
            }}
            onSave={() => void savePasted()}
            saving={actions.update.isPending}
          />
        ),
      },
    ],
    check:
      origin === 'provider'
        ? needsPaste
          ? { state: 'idle', label: 'Not saved yet' }
          : { state: 'ok', label: 'Secret saved' }
        : held
          ? saved
            ? { state: 'ok', label: 'Secret copied' }
            : { state: 'waiting', label: 'Waiting for you to copy it' }
          : { state: 'idle', label: 'Make a new secret to see it again' },
  };
  const testStep: InstructionStep = {
    id: 'test',
    title: 'Send a test',
    where: place,
    parts: setup.test.command
      ? [{ t: 'command', label: 'Test command', code: setup.test.command }]
      : [],
    check: {
      state: verified ? 'ok' : 'waiting',
      label: verified ? 'Signed delivery seen' : 'Waiting for a delivery…',
      at: verifiedAt,
      live: live(),
    },
  };
  const shown = w.errors.secret ?? w.errors.copy;
  const body =
    w.id === 'add' ? (
      <AddGuide setup={setup} connectionId={connection.id} config={connection.config} />
    ) : w.id === 'secret' ? (
      <div className="flex min-w-0 flex-col gap-3">
        <Instructions label="Settle the secret" steps={[secretStep]} zone={zone} />
        {shown ? <ErrorLine>{shown}</ErrorLine> : null}
      </div>
    ) : (
      <Instructions label="Send a test" steps={[testStep]} zone={zone} />
    );
  const result = finished
    ? {
        title: `${provider} is sending`,
        icon: <Link2 aria-hidden />,
        next: [
          { title: 'Deliveries arrive', line: 'Each one shows in Activity.' },
          { title: 'Passes issue', line: issuesLine(connection) },
        ],
        secondary: {
          label: 'Add another',
          onSelect: () => void navigate({ to: '/admin/connections/new' }),
        },
        doneLabel: 'Open connection',
        onDone: open,
      }
    : undefined;
  return (
    <>
      <Breadcrumbs
        className="mb-3"
        items={[
          { label: 'Connections', to: '/admin/connections' },
          { label: connection.name, to: `/admin/connections/${connection.id}` },
          { label: 'Setup' },
        ]}
      />
      <WizardFrame
        title={`Set up ${connection.name}`}
        wizard={w}
        finishLabel="Finish setup"
        result={result}
        busy={actions.update.isPending}
        barMenu={
          w.id === 'test' && !verified
            ? [{ label: 'Skip for now', icon: SkipForward, onSelect: open }]
            : []
        }
        aside={<ProviderPanel setup={setup} seen={seen} live={w.id === 'test' ? null : live()} />}
        asideLabel="PassBook"
        onCancel={() => setLeaving(true)}
      >
        {body}
      </WizardFrame>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title="Leave setup?"
        description={`The connection stays, waiting for ${provider}.`}
        confirmLabel="Leave"
        cancelLabel="Keep setting up"
        onConfirm={open}
      />
    </>
  );
}
