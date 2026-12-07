import { createFileRoute } from '@tanstack/react-router';
import { RehearsalPage } from '../../../../../rehearsal/rehearsal-page.tsx';

export const Route = createFileRoute('/admin/o/$orgId/rehearsal/')({
  component: RehearsalPage,
});
