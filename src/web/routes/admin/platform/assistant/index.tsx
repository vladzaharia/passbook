import { createFileRoute } from '@tanstack/react-router';
import { AssistantBudgetPage } from '../../../../admin/assistant/budget-page.tsx';

export const Route = createFileRoute('/admin/platform/assistant/')({
  component: AssistantBudgetPage,
});
