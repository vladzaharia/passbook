import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { ConnectionSetup } from '@/shared/contracts/connection-setup.ts';
import type { ConnectionDetailSchema } from '@/shared/contracts/connections.ts';
import type { InstructionStep } from '../../ui/instructions/instructions.tsx';
import { Instructions } from '../../ui/instructions/instructions.tsx';
import { SetupSources } from '../../ui/webhook-setup/index.ts';
import type { SetupValues } from '../../ui/webhook-setup/types.ts';
import { providerGroup } from './create-wizard-steps.ts';
import { exampleBody } from './payload-example.ts';
import { SendSnippets } from './send-snippets.tsx';

type Detail = z.infer<typeof ConnectionDetailSchema>;

/** The server's guide steps as instructions: each names the side it is done on. */
export function guideSteps(setup: ConnectionSetup): InstructionStep[] {
  const provider = providerGroup(setup.provider.name);
  return (
    setup.steps
      // The Secret and Test steps have their own pages in the wizard.
      .filter((s) => s.id !== setup.secret.whereStep && !['test', 'send'].includes(s.id))
      .map((s) => ({
        id: s.id,
        title: s.title,
        where: s.side === 'provider' ? provider : 'In PassBook',
        parts: s.parts,
        verified: s.verified,
      }))
  );
}

/** The Add step: the guide as numbered instructions, with the send snippets for a custom sender. */
export function AddGuide({
  setup,
  connectionId,
  config,
}: {
  setup: ConnectionSetup;
  connectionId: string;
  config: Record<string, unknown>;
}) {
  const url = setup.values.endpointUrl ?? '';
  const values: SetupValues = {
    endpointUrl: url,
    ...(setup.values.signatureHeader ? { signatureHeader: setup.values.signatureHeader } : {}),
    ...(setup.values.timestampHeader ? { timestampHeader: setup.values.timestampHeader } : {}),
  };
  // An unconfirmed step says so itself; the foot speaks for the topics.
  const labelsMayDiffer = setup.subscriptions.topics.some((t) => t.verified === false);
  const steps = guideSteps(setup);
  const custom: ReactNode =
    setup.recipe === 'custom' ? (
      <SendSnippets
        url={url}
        signatureHeader={setup.values.signatureHeader}
        timestampHeader={setup.values.timestampHeader}
        body={exampleBody(config)}
      />
    ) : null;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Instructions
        label={`Add the webhook in ${setup.provider.name}`}
        steps={steps}
        values={values}
        topics={setup.subscriptions.topics}
        storageKey={`wallet-setup:${connectionId}`}
      />
      {custom}
      <SetupSources
        provider={setup.provider.name}
        consoleUrl={setup.provider.consoleUrl}
        docs={setup.provider.docs}
        checkedAt={setup.checkedAt}
        labelsMayDiffer={labelsMayDiffer}
      />
    </div>
  );
}

/** When passes issue after a delivery, as the tail of a sentence. */
export function issuesLine(c: Pick<Detail, 'mode' | 'autoCreate' | 'autoEmail'>): string {
  if (!c.autoCreate) return 'New records do not create passes.';
  const when = c.mode === 'webhook' ? 'on each delivery' : 'on each delivery and each sync';
  return `New records create passes ${when}${c.autoEmail ? ' and email them' : ''}.`;
}

/** The Test step: the sender's test command and the live check's verdict. */
export function testStepOf({
  setup,
  place,
  verified,
  verifiedAt,
  live,
}: {
  setup: ConnectionSetup;
  place: string;
  verified: boolean;
  verifiedAt: number | undefined;
  live: ReactNode;
}): InstructionStep {
  return {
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
      live,
    },
  };
}
