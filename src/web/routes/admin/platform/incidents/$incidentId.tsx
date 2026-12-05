import { createFileRoute } from '@tanstack/react-router';
import { IncidentDetail } from '../../../../admin/incidents/detail/incident-detail.tsx';

export const Route = createFileRoute('/admin/platform/incidents/$incidentId')({
  component: Page,
});

function Page() {
  const { incidentId } = Route.useParams();
  return <IncidentDetail id={incidentId} />;
}
