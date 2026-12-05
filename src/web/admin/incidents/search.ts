import { z } from 'zod';
import { IncidentListQuerySchema } from '@/shared/contracts/status.ts';

const field = IncidentListQuerySchema.shape;

/** The History filters in the URL. A value that does not parse is dropped, not an error page. */
export const IncidentSearchSchema = z.object({
  q: z
    .string()
    .optional()
    .transform((v) => v?.trim().slice(0, 80) || undefined)
    .catch(undefined),
  state: field.state.catch(undefined),
  impact: field.impact.catch(undefined),
  component: field.component.catch(undefined),
  audience: field.audience.catch(undefined),
});
export type IncidentSearch = z.infer<typeof IncidentSearchSchema>;

export const hasFilters = (s: IncidentSearch) =>
  Boolean(s.q || s.state || s.impact || s.component || s.audience);
