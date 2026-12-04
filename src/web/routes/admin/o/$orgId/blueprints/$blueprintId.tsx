import { createFileRoute, redirect } from '@tanstack/react-router';
import { currentBlueprintId } from '../../../../../../shared/retired-blueprints.ts';
import { BlueprintDetailPage } from '../../../../../admin/blueprints/blueprint-page.tsx';
import { blueprintSearchSchema } from '../../../../../admin/templates/search.ts';

function BlueprintRoute() {
  const { blueprintId } = Route.useParams();
  const { tab } = Route.useSearch();
  return <BlueprintDetailPage blueprintId={blueprintId} tab={tab} />;
}

export const Route = createFileRoute('/admin/o/$orgId/blueprints/$blueprintId')({
  validateSearch: blueprintSearchSchema,
  beforeLoad: ({ params, search }) => {
    const current = currentBlueprintId(params.blueprintId);
    if (current !== params.blueprintId)
      throw redirect({
        to: '/admin/o/$orgId/blueprints/$blueprintId',
        params: { ...params, blueprintId: current },
        search,
      });
  },
  component: BlueprintRoute,
});
