import { useQuery } from '@tanstack/react-query';
import { OrgRoleCatalogSchema } from '@/shared/contracts/org-roles.ts';
import { api } from '@/web/lib/api.ts';
import { RolePicker, type RolePickerProps } from './role-picker.tsx';

/** The org's role catalogue: levels and add-ons with what its plan allows. Off without an org id. */
export function useOrgRoleCatalog(orgId: string | null | undefined) {
  return useQuery({
    queryKey: ['orgs', 'roles', orgId ?? ''],
    queryFn: ({ signal }) =>
      api.get(`/api/v1/orgs/${encodeURIComponent(orgId ?? '')}/roles`, OrgRoleCatalogSchema, {
        signal,
      }),
    enabled: Boolean(orgId),
  });
}

/** RolePicker driven by the org's catalogue; every role shows open until it loads. */
export function OrgRolePicker({
  orgId,
  ...props
}: Omit<RolePickerProps, 'catalog'> & { orgId: string | null | undefined }) {
  const { data } = useOrgRoleCatalog(orgId);
  return <RolePicker {...props} catalog={data} />;
}
