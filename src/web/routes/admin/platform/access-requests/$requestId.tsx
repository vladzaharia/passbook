import { createFileRoute } from '@tanstack/react-router';
import { AccessRequestDetailPage } from '../../../../admin/access-requests/access-request-detail.tsx';

export const Route = createFileRoute('/admin/platform/access-requests/$requestId')({
  component: function AccessRequestRoute() {
    const { requestId } = Route.useParams();
    return <AccessRequestDetailPage requestId={requestId} />;
  },
});
