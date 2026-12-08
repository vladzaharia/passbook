import { createFileRoute } from '@tanstack/react-router';
import { AccessRequestsPage } from '../../../../admin/access-requests/access-requests-page.tsx';
import { parseAccessRequestsSearch } from '../../../../admin/access-requests/search.ts';

export const Route = createFileRoute('/admin/platform/access-requests/')({
  validateSearch: parseAccessRequestsSearch,
  component: function AccessRequestsRoute() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <AccessRequestsPage
        search={search}
        onSearch={(next) => void navigate({ search: next, replace: true })}
      />
    );
  },
});
