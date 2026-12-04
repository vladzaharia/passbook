import type { ReactNode } from 'react';
import type { ConnectionSetup } from '@/shared/contracts/connection-setup.ts';
import type { InstructionStep } from '../../ui/instructions/instructions.tsx';
import { Instructions } from '../../ui/instructions/instructions.tsx';
import { SetupSources } from '../../ui/webhook-setup/index.ts';
import type { SetupValues } from '../../ui/webhook-setup/types.ts';
import { providerGroup } from './create-wizard-steps.ts';
import { exampleBody } from './payload-example.ts';
import { SendSnippets } from './send-snippets.tsx';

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
