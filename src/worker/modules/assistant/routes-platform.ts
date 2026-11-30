import { AssistantBudgetSchema } from '../../../shared/contracts/assistant.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { budgetView } from './budget.ts';

/** Mount at /api/v1/platform. */
export const assistantPlatformRoutes = createRouter();

register(
  assistantPlatformRoutes,
  'assistant',
  {
    method: 'get',
    auth: { platform: 'platform:status', key: true },
    path: '/assistant/budget',
    summary: 'Assistant spend against the monthly budget, thresholds hit and the kill switch',
    response: AssistantBudgetSchema,
  },
  async (c) => c.json(await budgetView(serviceContext(c))),
);
