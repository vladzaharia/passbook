import type { z } from 'zod';
import type { ConnectionSetup } from '@/shared/contracts/connection-setup.ts';
import type { ConnectionDetailSchema } from '@/shared/contracts/connections.ts';
import {
  type ArrivalLoader,
  CopyRow,
  type ListenProps,
  LiveCheck,
  TopicChecklist,
} from '../../ui/webhook-setup/index.ts';
import { recordNoun } from './setup-api.ts';

type Detail = z.infer<typeof ConnectionDetailSchema>;
type State = Parameters<NonNullable<ListenProps['onChange']>>[0];

/** "your system" mid-sentence; the kit capitalises where a line starts with it. */
export const providerWords = (setup: ConnectionSetup) =>
  setup.recipe === 'custom' ? 'your system' : setup.provider.name;

/** The live check: waiting on what PassBook sees arrive. On the Test step it leads the page. */
export function ProviderLive({
  setup,
  connection,
  load,
  zone,
  notIssued,
  onState,
  actions,
}: {
  setup: ConnectionSetup;
  connection: Pick<Detail, 'createdAt'>;
  load: ArrivalLoader;
  zone: string;
  notIssued?: ReadonlySet<string> | undefined;
  onState: (state: State) => void;
  actions: NonNullable<ListenProps['actions']>;
}) {
  const provider = providerWords(setup);
  return (
    <LiveCheck
      mode="listen"
      provider={provider}
      load={load}
      since={connection.createdAt}
      topics={setup.subscriptions.topics}
      origin={setup.secret.origin}
      recipeFix={setup.troubleshooting}
      record={recordNoun(setup.recipe)}
      notIssued={notIssued}
      zone={zone}
      onChange={onState}
      actions={actions}
    />
  );
}

/** PassBook's side, beside the guide: the URL, the topics ticking as deliveries name them, and the live check unless it leads the page. */
export function ProviderPanel({
  setup,
  seen,
  live,
}: {
  setup: ConnectionSetup;
  seen: readonly string[];
  live: React.ReactNode;
}) {
  const topics = setup.subscriptions.topics;
  return (
    <>
      {setup.values.endpointUrl ? (
        <CopyRow label="Endpoint URL" value={setup.values.endpointUrl} />
      ) : null}
      {topics.length > 0 ? <TopicChecklist topics={topics} seen={seen} /> : null}
      {live}
    </>
  );
}
