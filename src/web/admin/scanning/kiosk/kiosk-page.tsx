import { useQuery } from '@tanstack/react-query';
import { ScanningSessionDetailSchema } from '@/shared/contracts/scanning-sessions.ts';
import { api } from '@/web/lib/api.ts';
import { useOrgScope, useResourceOrg } from '@/web/lib/org-filter.tsx';
import { DetailNotFound, detailError, PageHeader, SkeletonDetail } from '@/web/ui/index.ts';
import { sessionKeys } from '../sessions/api.ts';
import { KioskView } from './kiosk-view.tsx';

/** Loads the session, finds the kiosk on it and hands both to the view. */
export function KioskPage({ sessionId, deviceId }: { sessionId: string; deviceId: string }) {
  const scope = useOrgScope();
  const query = useQuery({
    queryKey: sessionKeys.detail(sessionId),
    queryFn: ({ signal }) =>
      api.get(`/api/v1/scanning-sessions/${sessionId}`, ScanningSessionDetailSchema, { signal }),
    refetchInterval: 5_000,
    refetchOnMount: 'always',
  });
  const s = query.data;
  const resourceScope = useResourceOrg(
    query.isFetchedAfterMount && !query.isError ? s?.orgId : undefined,
  );
  const header = (
    <PageHeader
      title="Kiosk"
      breadcrumbs={[
        { label: 'Scanning', to: '/admin/scanning' },
        { label: s?.name ?? 'Session' },
        { label: 'Kiosk' },
      ]}
    />
  );
  const device = s?.devices.find((d) => d.id === deviceId && d.deviceRole === 'kiosk');
  if (resourceScope === 'not-found' || (s && !device)) {
    return (
      <>
        {header}
        <DetailNotFound entity="scanner" to="/admin/scanning" back="scanning" />
      </>
    );
  }
  if (query.isError) {
    return detailError(query, {
      entity: 'scanner',
      to: '/admin/scanning',
      back: 'scanning',
      header,
    });
  }
  if (!s || !device || resourceScope !== 'ready' || scope.orgId !== s.orgId) {
    return (
      <>
        {header}
        <SkeletonDetail label="Loading kiosk" />
      </>
    );
  }
  return (
    <KioskView
      key={`${s.id}:${device.id}`}
      session={s}
      device={device}
      canManage={Boolean(scope.membership?.capabilities.includes('scanning:manage'))}
    />
  );
}
