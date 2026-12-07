import { createFileRoute } from '@tanstack/react-router';
import { IncidentsPage } from '../../../../admin/incidents/incidents-page.tsx';
import { IncidentSearchSchema } from '../../../../admin/incidents/search.ts';

export const Route = createFileRoute('/admin/platform/incidents/')({
  validateSearch: IncidentSearchSchema,
  component: function IncidentsRoute() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <IncidentsPage
        search={search}
        onSearch={(patch) =>
          void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
        }
      />
    );
  },
});
