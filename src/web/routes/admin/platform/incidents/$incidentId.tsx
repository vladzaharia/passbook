import { createFileRoute } from '@tanstack/react-router';
import { PageHeader } from '../../../../ui/index.ts';

/** Placeholder until the detail page (W2) replaces it. */
export const Route = createFileRoute('/admin/platform/incidents/$incidentId')({
  component: () => <PageHeader title="Incident" />,
});
