import { useQuery } from '@tanstack/react-query';
import { OrgRoleCatalogSchema } from '@/shared/contracts/org-roles.ts';
import { api } from '@/web/lib/api.ts';
import { ErrorLine } from '../error-line.tsx';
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

/**
 * RolePicker driven by the org's catalogue; roles not held stay disabled until it loads. A failed load shows
 * an error line and keeps every role open: the server's plan gate still refuses on save.
 */
export function OrgRolePicker({
  orgId,
  ...props
}: Omit<RolePickerProps, 'catalog'> & { orgId: string | null | undefined }) {
  const { data, isError, isPending } = useOrgRoleCatalog(orgId);
  return (
    <div className="flex flex-col gap-2">
      <RolePicker {...props} catalog={data} pending={isPending && Boolean(orgId)} />
      {isError ? (
        <ErrorLine>Could not load plan limits. Roles may be refused on save.</ErrorLine>
      ) : null}
    </div>
  );
}
