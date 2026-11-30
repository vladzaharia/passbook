import { useNavigate } from '@tanstack/react-router';
import { Copy, SkipForward } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { z } from 'zod';
import type { ConnectionSetup } from '@/shared/contracts/connection-setup.ts';
import type { ConnectionDetailSchema } from '@/shared/contracts/connections.ts';
import { copyText } from '../../lib/clipboard.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { CodeBlock, ConfirmDialog, toast, useWizard, WizardFrame } from '../../ui/index.ts';
import { TwoSided, useRotateSecret } from '../../ui/webhook-setup/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { useTemplate } from '../templates/api.ts';
import { useConnectionActions } from './api.ts';
import { ConnectGuide } from './connect-guide.tsx';
import { providerGroup, providerOrder, railSteps } from './create-wizard-steps.ts';
import { ProviderLive, ProviderPanel, ProviderStrip } from './provider-panel.tsx';
import { finishFacts, providerResult, providerSections } from './provider-review.tsx';
import { signingSecretError } from './recipe-copy.ts';
import { SecretStep } from './secret-step.tsx';
import { arrivalLoader, useNotIssued } from './setup-api.ts';
import { dropSecret, heldSecret } from './setup-handoff.ts';
import { generateSecret } from './webhook.tsx';
import { WizardCrumbs } from './wizard-page.tsx';

type Detail = z.infer<typeof ConnectionDetailSchema>;
type Overlap = 0 | 3600 | 86_400 | 604_800;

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
  const order = providerOrder(origin);
  const secretAt = order.indexOf('secret');
  const [held, setHeld] = useState(() => heldSecret(connection.id));
  const [replacing, setReplacing] = useState(openAt === 'secret');
  const [saved, setSaved] = useState(false);
  const [pasted, setPasted] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [finished, setFinished] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const [head, setHead] = useState<string | undefined>(undefined);
  const [verified, setVerified] = useState(connection.firstVerifiedArrivalAt !== null);
  const hasSecret = setup.values.hasSecret;
  const pasteError = signingSecretError(setup.secret, pasted, provider);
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
  const template = useTemplate(
    templateOrg ? (connection.defaultTemplateId ?? undefined) : undefined,
    templateOrg,
  );
  const url = setup.values.endpointUrl ?? '';
  const custom = setup.recipe === 'custom';

  const open = () =>
    void navigate({
      to: '/admin/connections/$connectionId',
      params: { connectionId: connection.id },
      replace: true,
    });
  const holding = origin === 'passbook' && Boolean(held);
  const pasting = origin === 'provider' && (!hasSecret || replacing);
  const wizard = useWizard<string>({
    steps: [
      ...railSteps({ provider, origin, locked: true, summary: sourceLabel }),
      { id: 'wrap', title: 'Review', group: providerGroup(provider) },
    ],
    errors: {
      secret: {
        ...(holding && !saved ? { copy: 'Copy the secret.' } : {}),
        ...(pasting ? { paste: pasteError ?? 'Save the secret.' } : {}),
      },
      test: verified ? {} : { sent: 'Send a test first.' },
    },
    hints: {
      secret: holding ? 'Copy the secret.' : 'Save the secret.',
      test: 'Send a test first.',
    },
    fieldStep: {},
    lockedBefore: order[0] as string,
    lockedReason: 'Change this on the connection.',
    onFinish: () => setFinished(true),
  });
  const id = wizard.id;
  const advance = () =>
    wizard.jump(order[Math.min(order.indexOf(id as never) + 1, order.length - 1)] ?? 'test');
  const goSecret = () => {
    setReplacing(true);
    wizard.jump('secret');
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
  useLayoutEffect(() => {
    const start = openAt === 'secret' ? 'secret' : held || !hasSecret ? undefined : 'test';
    if (start) wizard.jump(start);
  }, []);
  // The held secret is shown once: copied, it is dropped as the step is left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on step change
  useEffect(() => {
    if (holding && saved && order.indexOf(id as never) > secretAt) {
      dropSecret(connection.id);
      setHeld(undefined);
      setSaved(false);
    }
  }, [id]);

  async function savePasted(): Promise<void> {
    if (pasteError || !pasted.trim()) return;
    try {
      await actions.update.mutateAsync({ webhookSecret: pasted.trim() });
      setPasted('');
      setReplacing(false);
      advance();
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
        if (s.verified) setVerified(true);
        setHead(s.head);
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

  const connectGuide = (
    <ConnectGuide
      setup={setup}
      connectionId={connection.id}
      config={connection.config}
      url={url}
      custom={custom}
      provider={provider}
    />
  );
  const secretGuide = (
    <SecretStep
      setup={setup}
      held={held}
      hasSecret={hasSecret}
      replacing={replacing}
      onReplace={() => setReplacing(true)}
      pasted={pasted}
      onPaste={setPasted}
      pasteError={pasteError}
      onSave={() => void savePasted()}
      rotate={rotate}
      saved={saved}
      onSaved={setSaved}
      onRotated={() => {
        rotate.reset();
        advance();
      }}
    />
  );
  // The test leads with its result: at every width it is on the page, not behind a disclosure.
  const testGuide = (
    <div className="flex max-w-xl min-w-0 flex-col gap-4">
      {live()}
      {setup.test.command ? (
        <CodeBlock code={setup.test.command} label="Test command" maxHeight="max-h-24" wrap />
      ) : null}
    </div>
  );

  const barMenu =
    id === 'connect'
      ? [
          {
            label: 'Copy URL',
            icon: Copy,
            phoneOnly: true,
            onSelect: () => void copyText(url, 'URL'),
          },
        ]
      : id === 'test' && !verified
        ? [{ label: 'Skip for now', icon: SkipForward, onSelect: open }]
        : [];
  const facts = finishFacts(setup.subscriptions.topics, seen, template.data?.name);
  const crumbs = [
    { label: 'Connections', to: '/admin/connections' },
    { label: connection.name, to: `/admin/connections/${connection.id}` },
    { label: 'Set up' },
  ];
  return (
    <>
      <WizardCrumbs title={`Set up ${provider}`} crumbs={crumbs} />
      <WizardFrame
        title={`Set up ${provider}`}
        wizard={wizard}
        finishLabel="Finish"
        busy={actions.update.isPending}
        review={{
          step: 'wrap',
          sections: providerSections({
            url,
            secret: hasSecret ? 'Saved' : 'Not set',
            topics: setup.subscriptions.topics,
            seen,
            issues: template.data?.name,
          }),
          onEdit: wizard.go,
        }}
        result={
          finished
            ? providerResult({
                provider,
                facts,
                onOpen: open,
                onAnother: () => void navigate({ to: '/admin/connections/new' }),
              })
            : undefined
        }
        barMenu={barMenu}
        onCancel={() => setLeaving(true)}
      >
        <TwoSided
          guideLabel={providerGroup(provider)}
          guide={id === 'connect' ? connectGuide : id === 'secret' ? secretGuide : testGuide}
          panel={<ProviderPanel setup={setup} seen={seen} live={id === 'test' ? null : live()} />}
          strip={
            <ProviderStrip
              url={url}
              topics={setup.subscriptions.topics}
              seen={seen}
              verified={verified}
              head={head}
            />
          }
        />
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
