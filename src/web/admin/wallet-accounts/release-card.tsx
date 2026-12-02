import type { WalletProvider } from '@/shared/contracts/wallet-providers.ts';
import { Card, CardBody, CardHeader, SkeletonRows } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useWalletRelease } from './queries.ts';
import { RELEASE_COPY } from './release-copy.ts';
import { ReleaseMode } from './release-mode.tsx';

/**
 * Where a provider stands on release: Live and Test as two columns of the same rows, then the
 * enable-ready dry run. The card reads the state and never changes it: turning a wallet on is a
 * code change (the flip PR).
 */
export function ReleaseCard({ provider }: { provider: WalletProvider }) {
  const report = useWalletRelease();
  const modes = report.data?.releases.filter((r) => r.provider === provider) ?? [];
  return (
    <Card>
      <CardHeader title={RELEASE_COPY.title} />
      <CardBody className="@container">
        {report.isPending ? (
          <div className="min-h-64">
            <SkeletonRows rows={5} label="Loading release" />
          </div>
        ) : report.isError ? (
          <QueryFailed
            error={report.error}
            subject="Release"
            onRetry={() => report.refetch()}
            compact
          />
        ) : (
          <div className="grid gap-x-8 gap-y-6 @2xl:grid-cols-2">
            {modes
              .sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'live' ? -1 : 1))
              .map((r) => (
                <ReleaseMode key={r.mode} release={r} />
              ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
