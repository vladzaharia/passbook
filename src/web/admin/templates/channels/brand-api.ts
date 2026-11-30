import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SetTemplateBrandResponseSchema,
  TemplateBrandPreviewSchema,
} from '@/shared/contracts/template-brand.ts';
import { api } from '../../../lib/api.ts';
import { useReleaseLists } from '../releases/api.ts';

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

/**
 * The brand of the Live release and the brand its predecessors carried, when it changed: the
 * passes issued under that one stay there. `undefined` while the releases load.
 */
export function useLiveBrands(
  templateId: string,
  orgId: string,
): { live: string | null; left: string | null | undefined } | undefined {
  const { releases } = useReleaseLists(templateId, { orgId, mode: 'live', provider: 'apple' });
  const data = releases.data;
  if (!data) return undefined;
  const live = data.active?.brandId ?? null;
  const older = data.items.find((r) => r.id !== data.active?.id && (r.brandId ?? null) !== live);
  return { live, left: older ? (older.brandId ?? null) : undefined };
}
