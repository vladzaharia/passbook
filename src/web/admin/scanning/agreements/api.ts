import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { pageOf } from '@/shared/contracts/common.ts';
import {
  type Agreement,
  type AgreementCreateSchema,
  AgreementListSchema,
  type AgreementPatchSchema,
  AgreementSchema,
  type AgreementVersion,
  type AgreementVersionCreateSchema,
  AgreementVersionSchema,
} from '@/shared/contracts/scan-agreements.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';

const VersionPageSchema = pageOf(AgreementVersionSchema);
const base = '/api/v1/scan-agreements';
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;
const PAGES = 10;

export const agreementKeys = {
  all: ['admin', 'scanning', 'agreements'] as const,
  list: (mode: string, orgId: string | undefined) =>
    [...agreementKeys.all, 'list', mode, orgId ?? null] as const,
  one: (mode: string, id: string) => [...agreementKeys.all, 'one', mode, id] as const,
  versions: (mode: string, id: string) => [...agreementKeys.all, 'versions', mode, id] as const,
};

/** Every agreement of the org in this mode, archived ones included. */
export function useAgreements(orgId: string) {
  const mode = useMode();
  const scope = useOrgScope();
  const allowed = Boolean(
    !scope.isLoading &&
      !scope.isError &&
      orgId === scope.orgId &&
      scope.membership?.capabilities.includes('scanning:read'),
  );
  return useQuery({
    queryKey: [...agreementKeys.list(mode, orgId), allowed],
    enabled: allowed,
    queryFn: async ({ signal }): Promise<Agreement[]> => {
      const items: Agreement[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < PAGES; page++) {
        const next = await api.get(base, AgreementListSchema, {
          query: { orgId, cursor, limit: 100 },
          signal,
        });
        items.push(...next.items);
        if (!next.nextCursor) break;
        cursor = next.nextCursor;
      }
      return items;
    },
  });
}

export function useAgreement(id: string) {
  const mode = useMode();
  return useQuery({
    queryKey: agreementKeys.one(mode, id),
    queryFn: ({ signal }) => api.get(path(id), AgreementSchema, { signal }),
    refetchOnMount: 'always',
  });
}

/** All versions, newest first. */
export function useVersions(id: string) {
  const mode = useMode();
  return useQuery({
    queryKey: agreementKeys.versions(mode, id),
    queryFn: async ({ signal }): Promise<AgreementVersion[]> => {
      const items: AgreementVersion[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < PAGES; page++) {
        const next = await api.get(`${path(id)}/versions`, VersionPageSchema, {
          query: { cursor, limit: 100 },
          signal,
        });
        items.push(...next.items);
        if (!next.nextCursor) break;
        cursor = next.nextCursor;
      }
      return items;
    },
    refetchOnMount: 'always',
  });
}

function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: agreementKeys.all });
}

type VersionInput = z.input<typeof AgreementVersionCreateSchema>;

/** Creates the agreement, then its first version as a draft. A failed second step is returned, not thrown: the agreement exists. */
export function useCreateAgreement(orgId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (input: {
      agreement: z.input<typeof AgreementCreateSchema>;
      version: VersionInput;
    }) => {
      const agreement = await api.post(base, AgreementSchema, input.agreement, {
        query: { orgId },
      });
      let versionError: unknown;
      try {
        await api.post(`${path(agreement.id)}/versions`, AgreementVersionSchema, input.version);
      } catch (cause) {
        versionError = cause;
      }
      return { agreement, versionError };
    },
    onSuccess: refresh,
  });
}

export function useAddVersion(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: VersionInput) =>
      api.post(`${path(id)}/versions`, AgreementVersionSchema, body),
    onSuccess: refresh,
  });
}

export function useEditVersion(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ version, body }: { version: number; body: VersionInput }) =>
      api.patch(`${path(id)}/versions/${version}`, AgreementVersionSchema, body),
    onSuccess: refresh,
  });
}

export function usePatchAgreement() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: z.input<typeof AgreementPatchSchema> }) =>
      api.patch(path(id), AgreementSchema, body),
    onSuccess: refresh,
  });
}

export function usePublishVersion(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (version: number) =>
      api.post(`${path(id)}/versions/${version}/publish`, AgreementSchema),
    onSuccess: refresh,
  });
}
