import {
  Card,
  CardBody,
  CardHeader,
  type InstructionStep,
  Instructions,
  Skeleton,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { useConnectionSetup } from './setup-api.ts';

/**
 * The Zapier guide the API serves: the key made here, then pasted into the PassBook app there.
 * The last step ticks once a Zap's hook has delivered, so the guide ends when it works.
 */
export function ZapierGuide({
  connectionId,
  orgId,
  lastSeen,
}: {
  connectionId: string;
  orgId: string;
  /** The latest successful delivery to any of the connection's hooks, in ms; null before the first. */
  lastSeen: number | null;
}) {
  const setup = useConnectionSetup(connectionId);
  const zone = useOrgTimeZone(orgId);
  const served = setup.data?.steps ?? [];
  const steps: InstructionStep[] = served.map((s, i) => ({
    id: s.id,
    title: s.title,
    where: s.side === 'passbook' ? 'In PassBook' : 'In Zapier',
    parts: s.parts,
    verified: s.verified,
    check:
      i === served.length - 1
        ? lastSeen === null
          ? { state: 'waiting', label: 'Waiting for the first Zap run' }
          : { state: 'ok', label: 'Zap ran', at: lastSeen }
        : undefined,
  }));
  return (
    <Card>
      <CardHeader title="Set up" />
      <CardBody>
        {setup.isError ? (
          <QueryFailed
            compact
            subject="the guide"
            error={setup.error}
            onRetry={() => setup.refetch()}
          />
        ) : setup.data ? (
          <Instructions
            label="Steps in Zapier"
            steps={steps}
            values={{}}
            storageKey={`wallet-setup:${connectionId}`}
            zone={zone}
          />
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </CardBody>
    </Card>
  );
}
