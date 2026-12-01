import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { SkeletonDetail } from '../../../../../ui/index.ts';

const AgreementPage = lazy(() =>
  import('../../../../../admin/scanning/agreements/agreement-page.tsx').then((m) => ({
    default: m.AgreementPage,
  })),
);

function AgreementRoute() {
  return (
    <Suspense fallback={<SkeletonDetail label="Loading agreement" />}>
      <AgreementPage agreementId={Route.useParams().agreementId} />
    </Suspense>
  );
}

export const Route = createFileRoute('/admin/o/$orgId/scanning/agreements/$agreementId')({
  component: AgreementRoute,
});
