import { createFileRoute } from '@tanstack/react-router';
import { OrgNotFound } from '../../../../../admin/orgs/org-not-found.tsx';
import { RequestDetailPage } from '../../../../../admin/privacy/request-detail-page.tsx';
import { useOrgScope, useResourceOrg } from '../../../../../lib/org-filter.tsx';
import { SkeletonDetail } from '../../../../../ui/index.ts';

export const Route = createFileRoute('/admin/o/$orgId/privacy/$requestId')({
  component: function OrgRequestRoute() {
    const { orgId, requestId } = Route.useParams();
    const { membership } = useOrgScope();
    const resource = useResourceOrg(orgId);
    if (resource === 'not-found' || resource === 'choose-org') return <OrgNotFound />;
    if (resource !== 'ready' || !membership) return <SkeletonDetail label="Loading organization" />;
    return (
      <RequestDetailPage
        key={requestId}
        orgId={orgId}
        requestId={requestId}
        membership={membership}
      />
    );
  },
});
