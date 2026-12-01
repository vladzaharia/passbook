import { createFileRoute } from '@tanstack/react-router';
import { ConnectionsPage } from '../../../../workbench/tools/tool-connections.tsx';

export const Route = createFileRoute('/workbench/o/$orgId/connections')({
  component: ConnectionsPage,
});
