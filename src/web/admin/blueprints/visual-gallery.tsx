/** The blueprint gallery with no sign-in, over the baked blueprints: `/login?visual=blueprint-gallery` (`/` is the marketing page). Dev and e2e builds only. */
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { useState } from 'react';
import { bakedTemplates } from '@/generated/baked-templates.ts';
import { OrgCapabilitySchema } from '@/shared/contracts/org-membership.ts';
import { AppProviders } from '../../lib/providers.tsx';
import { createQueryClient } from '../../lib/query-client.ts';
import { createAppRouter } from '../../router.tsx';

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

const ORG = '0190a000-0000-7000-8000-000000000001';
const blueprints = bakedTemplates.filter((t) => t.blueprint);

const summary = (t: (typeof blueprints)[number]) => {
  const d = (t.manifest as { display?: Record<string, unknown> }).display ?? {};
  return {
    id: t.id,
    orgId: null,
    orgName: null,
    slug: t.slug,
    name: t.name,
    description: t.description,
    origin: 'baked',
    status: 'active',
    activeVersion: t.version,
    styles: t.styles,
    blueprint: true,
    shared: false,
    icon: typeof d.icon === 'string' ? d.icon : null,
    group: typeof d.group === 'string' ? d.group : null,
    family: d.family,
    variant: d.variant,
    aliases: Array.isArray(d.aliases) ? d.aliases : [],
    brandId: null,
    fromBlueprint: null,
    passCount: 0,
    openReview: false,
    createdAt: 0,
    updatedAt: 0,
  };
};

const preview = (t: (typeof blueprints)[number]) => ({
  id: t.id,
  passJson: t.passJson,
  warnings: [],
  assetBaseUrl: `/templates/${t.slug}/${t.version}`,
  assetNames: t.assets.map((a) => a.name),
});

function stubFetch() {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : 'url' in input ? input.url : String(input),
      location.href,
    );
    const p = url.pathname;
    if (p === '/api/v1/session')
      return ok({
        authenticated: true,
        user: { id: 'u1', name: 'Visual', primaryEmail: 'visual@example.com' },
        roles: ['admin', 'user'],
        csrfToken: 'x',
        amr: 'oidc',
        authTime: Date.now(),
        expiresAt: 4_000_000_000_000,
      });
    if (p === '/api/v1/orgs/memberships/me')
      return ok({
        items: [
          {
            id: 'm1',
            orgId: ORG,
            orgName: 'Visual Org',
            orgSlug: 'visual',
            personal: false,
            userId: 'u1',
            roles: ['org_admin'],
            capabilities: OrgCapabilitySchema.options,
            createdAt: 1_700_000_000_000,
            revokedAt: null,
          },
        ],
        nextCursor: null,
      });
    if (p === '/api/v1/templates') return ok({ items: blueprints.map(summary), nextCursor: null });
    if (p === '/api/v1/templates/previews') {
      const ids = (url.searchParams.get('ids') ?? '').split(',');
      return ok({ items: blueprints.filter((t) => ids.includes(t.id)).map(preview) });
    }
    if (p.startsWith('/api/v1/')) return ok({ items: [], nextCursor: null });
    return real(input, init);
  };
}

/** The real admin shell and gallery; only the API is answered locally. */
export function BlueprintGalleryVisual() {
  const [ctx] = useState(() => {
    stubFetch();
    const queryClient = createQueryClient();
    const router = createAppRouter({
      queryClient,
      history: createMemoryHistory({ initialEntries: [`/admin/o/${ORG}/blueprints`] }),
    });
    return { queryClient, router };
  });
  return (
    <AppProviders queryClient={ctx.queryClient}>
      <RouterProvider router={ctx.router} />
    </AppProviders>
  );
}
