import type { ConnectionSetup } from '@/shared/contracts/connection-setup.ts';
import { SetupSources, SetupSteps } from '../../ui/webhook-setup/index.ts';
import { exampleBody } from './payload-example.ts';
import { SendSnippets } from './send-snippets.tsx';

/** The Secret and Test steps have their own pages: Connect shows the rest of the guide. */
export function ConnectGuide({
  setup,
  connectionId,
  config,
  url,
  custom,
  provider,
}: {
  setup: ConnectionSetup;
  connectionId: string;
  config: Parameters<typeof exampleBody>[0];
  url: string;
  custom: boolean;
  provider: string;
}) {
  const guideSteps = setup.steps.filter(
    (s) => s.id !== setup.secret.whereStep && !['test', 'send'].includes(s.id),
  );
  const labelsMayDiffer =
    setup.steps.some((s) => s.verified === false) ||
    setup.subscriptions.topics.some((t) => t.verified === false);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SetupSteps
        steps={guideSteps}
        values={{
          endpointUrl: url,
          ...(setup.values.signatureHeader
            ? { signatureHeader: setup.values.signatureHeader }
            : {}),
          ...(setup.values.timestampHeader
            ? { timestampHeader: setup.values.timestampHeader }
            : {}),
        }}
        topics={setup.subscriptions.topics}
        storageKey={`wallet-setup:${connectionId}`}
      />
      {custom ? (
        <SendSnippets
          url={url}
          signatureHeader={setup.values.signatureHeader}
          timestampHeader={setup.values.timestampHeader}
          body={exampleBody(config)}
        />
      ) : null}
      <SetupSources
        provider={provider}
        consoleUrl={setup.provider.consoleUrl}
        docs={setup.provider.docs}
        checkedAt={setup.checkedAt}
        labelsMayDiffer={labelsMayDiffer}
      />
    </div>
  );
}
