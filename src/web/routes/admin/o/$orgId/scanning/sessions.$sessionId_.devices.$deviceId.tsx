import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { SkeletonDetail } from '../../../../../ui/index.ts';

const KioskPage = lazy(() =>
  import('../../../../../admin/scanning/kiosk/kiosk-page.tsx').then((m) => ({
    default: m.KioskPage,
  })),
);
function KioskRoute() {
  const { sessionId, deviceId } = Route.useParams();
  return (
    <Suspense fallback={<SkeletonDetail label="Loading kiosk" />}>
      <KioskPage sessionId={sessionId} deviceId={deviceId} />
    </Suspense>
  );
}
export const Route = createFileRoute(
  '/admin/o/$orgId/scanning/sessions/$sessionId_/devices/$deviceId',
)({
  component: KioskRoute,
});
