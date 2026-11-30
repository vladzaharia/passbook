import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { z } from 'zod';
import { useOrgScope } from '../../../../../lib/org-filter.tsx';
import { SkeletonDetail } from '../../../../../ui/index.ts';

const BrandPage = lazy(() =>
  import('../../../../../admin/brand/brand-page.tsx').then((m) => ({ default: m.BrandPage })),
);

const searchSchema = z.object({ tab: z.enum(['brands']).optional().catch(undefined) });

function BrandRoute() {
  const { orgId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const { membership } = useOrgScope();
  if (!membership) return <SkeletonDetail label="Loading brand and channels" />;
  return (
    <Suspense fallback={<SkeletonDetail label="Loading brand and channels" />}>
      <BrandPage
        orgId={orgId}
        membership={membership}
        tab={tab ?? 'brand'}
        onTab={(next) =>
          void navigate({
            to: '/admin/o/$orgId/brand',
            params: { orgId },
            search: next === 'brands' ? { tab: 'brands' } : {},
          })
        }
      />
    </Suspense>
  );
}

export const Route = createFileRoute('/admin/o/$orgId/brand/')({
  validateSearch: searchSchema,
  component: BrandRoute,
});
