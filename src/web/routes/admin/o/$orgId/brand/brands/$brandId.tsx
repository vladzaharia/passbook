import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { useOrgScope } from '../../../../../../lib/org-filter.tsx';
import { SkeletonDetail } from '../../../../../../ui/index.ts';

const BrandDetail = lazy(() =>
  import('../../../../../../admin/brands/brand-detail.tsx').then((m) => ({
    default: m.BrandDetail,
  })),
);

function BrandDetailRoute() {
  const { orgId, brandId } = Route.useParams();
  const { membership } = useOrgScope();
  if (!membership) return <SkeletonDetail label="Loading brand" />;
  return (
    <Suspense fallback={<SkeletonDetail label="Loading brand" />}>
      <BrandDetail
        orgId={orgId}
        brandId={brandId}
        canManage={membership.capabilities.includes('org:manage')}
      />
    </Suspense>
  );
}

export const Route = createFileRoute('/admin/o/$orgId/brand/brands/$brandId')({
  component: BrandDetailRoute,
});
