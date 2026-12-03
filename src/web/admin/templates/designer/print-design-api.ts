import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  const q = usePrintDesignQuery(orgId, size);
  return useQuery({ ...q(id, faces), enabled: Boolean(orgId && id) });
}

/** The query of one design's detail, so a pick can load the design it moves to and share the cache. */
function usePrintDesignQuery(orgId: string | undefined, size: PaperSize) {
  const api = useToolApi();
  const mode = useToolMode();
  const toolKey = useToolKey();
  return (id: string | undefined, faces?: 'both' | 'front') => ({
    queryKey: ['admin', 'templates', 'print-design', orgId, id, size, faces, mode, ...toolKey],
    retry: false,
    queryFn: ({ signal }: { signal?: AbortSignal }) =>
      api.get(`/api/v1/orgs/${orgId}/print-designs/${id}`, PrintDesignDetailSchema, {
        ...(signal ? { signal } : {}),
        query: faces ? { size, faces } : { size },
      }),
  });
}

/** Loads (or reuses) a design's detail by id: the wizard needs the new design's blocks before it switches. */
export function usePrintDesignLoader(orgId: string | undefined, size: PaperSize) {
  const qc = useQueryClient();
  const q = usePrintDesignQuery(orgId, size);
  return (id: string) => qc.fetchQuery(q(id));
}
