import { createFileRoute, redirect } from '@tanstack/react-router';
import { currentBlueprintId } from '../../../../../../shared/retired-blueprints.ts';
import { UseBlueprintPage } from '../../../../../admin/blueprints/use-page.tsx';

function UseRoute() {
  const { blueprintId, orgId } = Route.useParams();
  return <UseBlueprintPage blueprintId={blueprintId} orgId={orgId} />;
}

export const Route = createFileRoute('/admin/o/$orgId/blueprints/$blueprintId_/use')({
  beforeLoad: ({ params }) => {
    const current = currentBlueprintId(params.blueprintId);
    if (current !== params.blueprintId)
      throw redirect({
        to: '/admin/o/$orgId/blueprints/$blueprintId_/use',
        params: { ...params, blueprintId: current },
      });
  },
  component: UseRoute,
});
