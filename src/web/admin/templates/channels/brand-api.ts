import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SetTemplateBrandResponseSchema,
  TemplateBrandPreviewSchema,
} from '@/shared/contracts/template-brand.ts';
import { api } from '../../../lib/api.ts';

const path = (templateId: string) => `/api/v1/templates/${encodeURIComponent(templateId)}/brand`;
const key = (templateId: string) => ['admin', 'templates', 'brand', templateId] as const;

/** Live passes that stay on their brand if the draft moves to `brandId` (null: the organization). */
export function useBrandPreview(templateId: string, brandId: string | null, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...key(templateId), 'preview', brandId],
    queryFn: ({ signal }) =>
      api.get(`${path(templateId)}/preview`, TemplateBrandPreviewSchema, {
        query: { brandId: brandId ?? '' },
        signal,
      }),
  });
}

export function useSetTemplateBrand(templateId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (brandId: string | null) =>
      api.put(path(templateId), SetTemplateBrandResponseSchema, { brandId }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin'] }),
  });
}
