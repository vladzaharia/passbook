import { useQuery } from '@tanstack/react-query';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import {
  PrintDesignDetailSchema,
  PrintDesignListResponseSchema,
} from '@/shared/contracts/print-designs.ts';
import { useToolApi, useToolKey, useToolMode } from '../../../lib/tool-api.tsx';

/** The designs that fit the template at this size, in picker order: its signature first. */
export function usePrintDesigns(
  orgId: string | undefined,
  templateId: string | undefined,
  size: PaperSize,
) {
  const api = useToolApi();
  const mode = useToolMode();
  const toolKey = useToolKey();
  return useQuery({
    queryKey: ['admin', 'templates', 'print-designs', orgId, templateId, size, mode, ...toolKey],
    enabled: Boolean(orgId && templateId),
    retry: false,
    queryFn: ({ signal }) =>
      api.get(`/api/v1/orgs/${orgId}/print-designs`, PrintDesignListResponseSchema, {
        signal,
        query: { templateId, size },
      }),
  });
}

/** One design with the slots each face draws at this size. */
export function usePrintDesign(
  orgId: string | undefined,
  id: string | undefined,
  size: PaperSize,
  faces?: 'both' | 'front',
) {
  const api = useToolApi();
  const mode = useToolMode();
  const toolKey = useToolKey();
  return useQuery({
    queryKey: ['admin', 'templates', 'print-design', orgId, id, size, faces, mode, ...toolKey],
    enabled: Boolean(orgId && id),
    retry: false,
    queryFn: ({ signal }) =>
      api.get(`/api/v1/orgs/${orgId}/print-designs/${id}`, PrintDesignDetailSchema, {
        signal,
        query: faces ? { size, faces } : { size },
      }),
  });
}
