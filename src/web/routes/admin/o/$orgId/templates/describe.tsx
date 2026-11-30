import { createFileRoute } from '@tanstack/react-router';
import { DescribePage } from '../../../../../admin/assistant/describe-page.tsx';

export const Route = createFileRoute('/admin/o/$orgId/templates/describe')({
  component: DescribePage,
});
