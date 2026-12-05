import { createFileRoute } from '@tanstack/react-router';
import { PageHeader } from '../../../../ui/index.ts';

/** Placeholder until the New incident wizard (W3) replaces it. */
export const Route = createFileRoute('/admin/platform/incidents/new')({
  component: () => <PageHeader title="New incident" />,
});
