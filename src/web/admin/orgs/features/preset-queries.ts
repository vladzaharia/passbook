import { useQuery } from '@tanstack/react-query';
import { EntitlementPresetsSchema } from '@/shared/contracts/entitlement-presets.ts';
import { api } from '@/web/lib/api.ts';

const PATH = '/api/v1/platform/entitlement-presets';
const KEY = ['platform', 'entitlement-presets'] as const;

export const usePresets = () =>
  useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get(PATH, EntitlementPresetsSchema, { signal }),
  });
