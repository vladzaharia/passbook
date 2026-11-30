import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import type { z } from 'zod';
import {
  type Brand,
  BrandListSchema,
  BrandSchema,
  type CreateBrandSchema,
} from '@/shared/contracts/brands.ts';
import { IdentityRunSchema, IdentitySchema } from '@/shared/contracts/identities.ts';
import { api, listQuery } from '@/web/lib/api.ts';

const base = (orgId: string) => `/api/v1/orgs/${encodeURIComponent(orgId)}/brands`;
export const brandsKey = (orgId: string) => ['orgs', 'brands', orgId] as const;

/** The org leads the first page; `slots` rides every page. */
export function useBrands(orgId: string, enabled = true) {
  return useInfiniteQuery(
    listQuery({
      enabled,
      queryKey: [...brandsKey(orgId), 'list'],
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get(base(orgId), BrandListSchema, { query: { cursor: pageParam, limit: 50 }, signal }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
  );
}

export function useBrand(orgId: string, brandId: string) {
  return useQuery({
    queryKey: [...brandsKey(orgId), 'one', brandId],
    queryFn: ({ signal }) =>
      api.get(`${base(orgId)}/${encodeURIComponent(brandId)}`, BrandSchema, { signal }),
  });
}

/**
 * Creates the brand, then starts its Apple ID. The Apple start asks for step-up: the dialog
 * opens, the click is not replayed, and the next click skips the brand that already exists.
 */
export function useCreateBrand(orgId: string) {
  const client = useQueryClient();
  const made = useRef<{ name: string; brand: Brand; key: string }>(undefined);
  return useMutation({
    mutationFn: async (input: {
      body: z.input<typeof CreateBrandSchema>;
      apple: boolean;
    }): Promise<Brand> => {
      if (made.current?.name !== input.body.name) {
        const brand = await api.post(base(orgId), BrandSchema, input.body);
        made.current = { name: input.body.name, brand, key: crypto.randomUUID() };
      }
      const { brand, key } = made.current;
      if (input.apple && brand.id && !brand.apple) {
        await api.post(
          `/api/v1/orgs/${encodeURIComponent(orgId)}/identities/apple`,
          IdentityRunSchema,
          { brandId: brand.id },
          { headers: { 'idempotency-key': key } },
        );
      }
      return brand;
    },
    onSuccess: () => {
      made.current = undefined;
      return client.invalidateQueries({ queryKey: brandsKey(orgId) });
    },
  });
}

export function useArchiveBrand(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (brandId: string) => api.delete(`${base(orgId)}/${encodeURIComponent(brandId)}`),
    onSuccess: () => client.invalidateQueries({ queryKey: brandsKey(orgId) }),
  });
}

/** Retire the brand's Apple ID; the server asks for step-up and the brand's name. */
export function useRetireAppleId(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ identityId, confirm }: { identityId: string; confirm: string }) =>
      api.post(`/api/v1/identities/${encodeURIComponent(identityId)}/retire`, IdentitySchema, {
        confirm,
      }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: brandsKey(orgId) }),
        client.invalidateQueries({ queryKey: ['identities'] }),
      ]),
  });
}
