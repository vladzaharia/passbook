import { CONNECTION_RESULT_COPY } from '@/shared/copy/connection-result.ts';
import { Button } from '../../ui/button.tsx';
import { type SetupTopic, topicProgress } from '../../ui/webhook-setup/index.ts';
import type { ResultSpec } from '../../ui/wizard/wizard-result.tsx';
import type { WizardReviewSection } from '../../ui/wizard/wizard-review.tsx';
import { DoneFacts } from './wizard-page.tsx';

/** What the test saw, in lines: the signature, the topics and what the connection issues. */
export function finishFacts(
  topics: readonly SetupTopic[],
  seen: readonly string[],
  issues: string | undefined,
): string[] {
  const progress = topicProgress(topics, seen);
  const missing = topics.filter((t) => t.required && !seen.includes(t.id)).map((t) => t.id);
  return [
    'Signature OK',
    ...(progress.of > 0
      ? [
          progress.seen >= progress.of
            ? `${progress.seen} of ${progress.of} required topics seen`
            : `${progress.seen} of ${progress.of} seen · ${missing.join(', ')} not seen yet`,
        ]
      : []),
    ...(issues ? [`Issues: ${issues}`] : []),
  ];
}

/** Everything the setup proved, by step, each with a way back. */
export function providerSections({
  url,
  secret,
  topics,
  seen,
  issues,
}: {
  url: string;
  secret: string;
  topics: readonly SetupTopic[];
  seen: readonly string[];
  issues: string | undefined;
}): WizardReviewSection<string>[] {
  const progress = topicProgress(topics, seen);
  return [
    { id: 'connect', title: 'Webhook', items: [{ label: 'URL', value: url, mono: true }] },
    { id: 'secret', title: 'Secret', items: [{ label: 'Status', value: secret }] },
    {
      id: 'test',
      title: 'Test',
      items: [
        { label: 'Signature', value: 'OK' },
        ...(progress.of > 0
          ? [{ label: 'Topics', value: `${progress.seen} of ${progress.of} seen` }]
          : []),
        ...(issues ? [{ label: 'Issues', value: issues }] : []),
      ],
    },
  ];
}

/** Done: the provider is connected; Done opens the connection. */
export function providerResult({
  provider,
  facts,
  onOpen,
  onAnother,
}: {
  provider: string;
  facts: readonly string[];
  onOpen: () => void;
  onAnother: () => void;
}): ResultSpec {
  return {
    title: CONNECTION_RESULT_COPY.provider.connected(provider),
    onDone: onOpen,
    body: (
      <DoneFacts facts={facts}>
        <Button variant="outline" onClick={onAnother}>
          {CONNECTION_RESULT_COPY.provider.another}
        </Button>
      </DoneFacts>
    ),
  };
}
