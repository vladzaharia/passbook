import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  CatalogDraftSchema,
  type CatalogPatchSchema,
  CatalogValidationSchema,
  CatalogVersionDetailSchema,
  CatalogVersionListSchema,
} from '@/shared/contracts/index.ts';
import { api } from '@/web/lib/api.ts';
import { isApiError } from '@/web/lib/errors.ts';

export type CatalogDraft = z.infer<typeof CatalogDraftSchema>;
export type CatalogPatch = z.infer<typeof CatalogPatchSchema>;

/** How a version's status reads. */
export const STATUS_LABEL: Readonly<Record<string, string>> = {
  draft: 'Draft',
  published: 'Published',
  retired: 'Retired',
};

const BASE = '/api/v1/platform/catalog/versions';

export const catalogKeys = {
  all: ['platform', 'catalog'] as const,
  versions: ['platform', 'catalog', 'versions'] as const,
  version: (id: number) => ['platform', 'catalog', 'version', id] as const,
  validate: (id: number) => ['platform', 'catalog', 'validate', id] as const,
  diff: (id: number) => ['platform', 'catalog', 'diff', id] as const,
};

/** Newest first, first page only. */
export function useCatalogVersions() {
  return useQuery({
    queryKey: catalogKeys.versions,
    queryFn: ({ signal }) => api.get(BASE, CatalogVersionListSchema, { signal }),
  });
}

/**
 * One version with its `etag`. The read returns the etag in the header only, so it is read there; writes
 * return it in the body. This is the one place that knows: when the read carries it in the body, this
 * becomes `api.get(path, CatalogDraftSchema, { signal })`.
 */
async function readVersion(id: number, signal?: AbortSignal): Promise<CatalogDraft> {
  const { data, headers } = await api.getWithHeaders(`${BASE}/${id}`, CatalogVersionDetailSchema, {
    ...(signal ? { signal } : {}),
  });
  return CatalogDraftSchema.parse({ ...data, etag: headers.get('etag') ?? '' });
}

export function useCatalogVersion(id: number | undefined) {
  return useQuery({
    queryKey: catalogKeys.version(id ?? 0),
    queryFn: ({ signal }) => readVersion(id as number, signal),
    enabled: id !== undefined,
  });
}

export function useCreateDraft() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(BASE, CatalogDraftSchema),
    onSuccess: (draft) => {
      client.setQueryData(catalogKeys.version(draft.version), draft);
      void client.invalidateQueries({ queryKey: catalogKeys.versions });
    },
  });
}

/** The version was published, so it takes no edits (CATALOG_NOT_DRAFT). */
export const isCatalogNotDraft = (cause: unknown): boolean =>
  isApiError(cause) && cause.code === 'CATALOG_NOT_DRAFT';

/** A save the draft refused because it changed since it was read (If-Match mismatch). */
export const isCatalogConflict = (cause: unknown): boolean =>
  isApiError(cause) && cause.isConflict && !isCatalogNotDraft(cause);

export interface SaveDraft {
  etag: string;
  patch: CatalogPatch;
}

/** Sends the patch with If-Match. A refused save leaves the draft as read: reloading is the user's call. */
export function usePatchDraft(version: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ etag, patch }: SaveDraft) =>
      api.patch(`${BASE}/${version}`, CatalogDraftSchema, patch, { ifMatch: etag }),
    onSuccess: (draft) => {
      client.setQueryData(catalogKeys.version(version), draft);
      void client.invalidateQueries({ queryKey: catalogKeys.validate(version) });
      void client.invalidateQueries({ queryKey: catalogKeys.diff(version) });
    },
  });
}

/** Validates the stored draft; the route takes no body, so unsaved edits are not part of it. */
export const validateVersion = (version: number) =>
  api.post(`${BASE}/${version}/validate`, CatalogValidationSchema);

/** Rule violations of a version; only errors block a publish. */
export function useValidateVersion(version: number | undefined) {
  return useQuery({
    queryKey: catalogKeys.validate(version ?? 0),
    queryFn: () => validateVersion(version as number),
    enabled: version !== undefined,
  });
}
