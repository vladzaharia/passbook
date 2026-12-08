import { createFileRoute } from '@tanstack/react-router';
import { NewIncidentPage } from '../../../../admin/incidents/new/new-incident-page.tsx';

export const Route = createFileRoute('/admin/platform/incidents/new')({
  component: NewIncidentPage,
});
