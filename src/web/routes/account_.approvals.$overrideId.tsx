import { createFileRoute } from '@tanstack/react-router';
import { ApprovalPage } from '../portal/approval-page.tsx';

export const Route = createFileRoute('/account_/approvals/$overrideId')({
  component: function ApprovalRoute() {
    const { overrideId } = Route.useParams();
    return <ApprovalPage overrideId={overrideId} />;
  },
});
