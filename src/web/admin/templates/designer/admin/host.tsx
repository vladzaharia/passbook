import { Link } from '@tanstack/react-router';
import { type ReactNode, useMemo } from 'react';
import { PassListSchema } from '@/shared/contracts/passes.ts';
import { api, sessionCsrfToken } from '../../../../lib/api.ts';
import { modeHeaders, useMode } from '../../../../lib/mode.ts';
import { useOrgScope } from '../../../../lib/org-filter.tsx';
import { saveBlob } from '../../../../lib/save-file.ts';
import { orgPath } from '../../../../lib/scope.ts';
import { PALETTE_LIMIT } from '../../../../lib/search.ts';
import type { ScanningSearch } from '../../../scanning/search.ts';
import {
  type DesignerHost,
  DesignerHostProvider,
  type DesignerLinkProps,
  fetchBytes,
  postBytes,
  sharedLoader,
  useDesignerHost,
} from '../host.tsx';
import { useAdminReleaseStep } from './release-step.tsx';

/** Where an unknown zone gets made; the Zones tab lands with the zones console. */
const ZONES_TAB: ScanningSearch = { tab: 'zones' as ScanningSearch['tab'] };

/** Admin's router links; `host.test.tsx` holds them to `adminPlace`. */
export function AdminLink({ place, ...rest }: DesignerLinkProps) {
  const { orgId } = useDesignerHost();
  if (place.to === 'zones') return <Link to="/admin/scanning" search={ZONES_TAB} {...rest} />;
  return (
    <Link
      to="/admin/templates/$templateId"
      params={{ templateId: place.templateId }}
      search={place.to === 'channels' ? { tab: 'channels' } : { orgId }}
      {...rest}
    />
  );
}

/** Admin's designer: the URL's organization, the session client and the Live/Test switch. */
export function AdminDesignerHost({ children }: { children: ReactNode }) {
  const { orgId, membership } = useOrgScope();
  const mode = useMode();
  const publishLive = membership?.capabilities.includes('templates:publish') ?? false;
  const canApproveProfilePolicies = membership?.capabilities.includes('templates:review') ?? false;
  const readsPasses = membership?.capabilities.includes('passes:read') ?? false;
  const orgName = membership?.orgName;
  const host = useMemo<DesignerHost>(
    () => ({
      kind: 'admin',
      orgId,
      orgName,
      canApproveProfilePolicies,
      mode,
      api,
      loadAsset: sharedLoader((path) => fetchBytes(path, { credentials: 'same-origin' })),
      searchPasses: async (q, signal) =>
        orgId && readsPasses
          ? (
              await api.get('/api/v1/passes', PassListSchema, {
                query: { q, orgId, limit: PALETTE_LIMIT },
                ...(signal ? { signal } : {}),
              })
            ).items
          : [],
      saveBlob,
      printSample: async (org, body, signal) => {
        const csrf = await sessionCsrfToken();
        return postBytes(`/api/v1/orgs/${org}/print-designs/preview`, body, {
          headers: { ...modeHeaders(), ...(csrf ? { 'x-csrf-token': csrf } : {}) },
          credentials: 'same-origin',
          ...(signal ? { signal } : {}),
        });
      },
      allows: { edit: true, save: true, publishLive },
      Link: AdminLink,
      crumbs: ({ templateId, name, create }) =>
        create
          ? [
              { label: 'Blueprints', to: '/admin/blueprints' },
              { label: create.blueprintName, to: `/admin/blueprints/${templateId}` },
              { label: 'New template' },
            ]
          : [
              { label: 'Templates', to: orgId ? orgPath(orgId, '/templates') : undefined },
              { label: name, to: orgId ? orgPath(orgId, `/templates/${templateId}`) : undefined },
              { label: 'Design' },
            ],
      useReleaseStep: useAdminReleaseStep,
    }),
    [orgId, orgName, mode, publishLive, readsPasses, canApproveProfilePolicies],
  );
  return <DesignerHostProvider host={host}>{children}</DesignerHostProvider>;
}
