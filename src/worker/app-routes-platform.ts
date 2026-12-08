import type { Hono } from 'hono';
import { accessRequestRoutes } from './modules/access-requests/routes.ts';
import { assistantPlatformRoutes } from './modules/assistant/routes-platform.ts';
import { platformBillingRoutes } from './modules/billing/routes-accounts.ts';
import { catalogPlatformRoutes } from './modules/billing/routes-catalog.ts';
import { catalogDraftRoutes } from './modules/billing/routes-catalog-draft.ts';
import { catalogPublishRoutes } from './modules/billing/routes-catalog-publish.ts';
import { platformCreditRoutes } from './modules/billing/routes-credits.ts';
import { platformEventPassRoutes } from './modules/billing/routes-event-pass.ts';
import { platformLinkageRoutes } from './modules/billing/routes-linkage.ts';
import { platformOverlayRoutes } from './modules/billing/routes-overlay.ts';
import { platformQuoteRoutes } from './modules/billing/routes-quotes.ts';
import { platformStatementCollectRoutes } from './modules/billing/routes-statement-collect.ts';
import { platformStatementFixRoutes } from './modules/billing/routes-statement-fix.ts';
import { platformStatementRoutes } from './modules/billing/routes-statements.ts';
import { platformIdentityRoutes } from './modules/identities/routes-platform.ts';
import { platformAppleRoutes } from './modules/identities/routes-wallet.ts';
import { platformInvitationRoutes } from './modules/idp/invitations/platform-routes.ts';
import { groupClaimsRoutes } from './modules/idp/routes-claims.ts';
import { idpGroupsRoutes } from './modules/idp/routes-groups.ts';
import { idpOperationRoutes } from './modules/idp/routes-ops.ts';
import { idpPlatformRoutes } from './modules/idp/routes-platform.ts';
import { platformAdminMemberRoutes } from './modules/idp/routes-platform-admin.ts';
import { idpSetupRoutes } from './modules/idp/routes-setup.ts';
import { orgClosedRoutes } from './modules/org-lifecycle/routes.ts';
import { platformOrgSsoRoutes } from './modules/org-sso/routes-suspend.ts';
import { platformEntitlementsRoutes } from './modules/orgs/routes-entitlements.ts';
import { platformPersonalLabelsRoutes } from './modules/orgs/routes-personal-labels.ts';
import { platformSecurityNoticeRoutes } from './modules/orgs/routes-security-notice.ts';
import { identityMoveRoutes } from './modules/passes/routes-identity-moves.ts';
import { retentionPlatformRoutes } from './modules/retention/routes.ts';
import { retentionPlatformReleaseRoutes } from './modules/retention/routes-platform-release.ts';
import { platformSettingsRoutes } from './modules/settings/routes-platform.ts';
import { alertsPlatformRoutes } from './modules/status/routes-alerts.ts';
import { usagePlatformRoutes } from './modules/usage/routes.ts';
import { walletPlatformRoutes } from './modules/wallet-providers/routes-platform-credentials.ts';
import { devicePassPlatformRoutes } from './modules/workbench/routes-device-pass-platform.ts';
import type { AppBindings } from './platform/context.ts';

type Mount = readonly [path: string, routes: Hono<AppBindings>];

/**
 * Platform-admin API routes (`/api/v1/platform/*`). Mount order sets the order of the OpenAPI components, so the groups interleave with the
 * other files as listed in app.ts. Append a line to the group it belongs with.
 */
export const platformMounts: readonly (readonly Mount[])[] = [
  [
    // Platform routes that declare their own key access.
    ['/api/v1/platform', platformSettingsRoutes],
    ['/api/v1/platform/catalog', catalogPlatformRoutes],
    ['/api/v1/platform/catalog', catalogDraftRoutes],
    ['/api/v1/platform/catalog', catalogPublishRoutes],
    ['/api/v1/platform', platformBillingRoutes],
    ['/api/v1/platform', platformCreditRoutes],
    ['/api/v1/platform', platformStatementRoutes],
    ['/api/v1/platform', platformStatementFixRoutes],
    ['/api/v1/platform', platformStatementCollectRoutes],
    ['/api/v1/platform', platformEventPassRoutes],
    ['/api/v1/platform', platformLinkageRoutes],
    ['/api/v1/platform', platformOverlayRoutes],
    ['/api/v1/platform', platformQuoteRoutes],
    ['/api/v1/platform', assistantPlatformRoutes],
    ['/api/v1/platform', devicePassPlatformRoutes],
    ['/api/v1/platform', retentionPlatformReleaseRoutes],
    ['/api/v1/platform', alertsPlatformRoutes],
    // Polaris ID routes declare their own key access (`{ platform, key? }`); a person-only one refuses a key with PERSON_REQUIRED.
    ['/api/v1/platform', idpOperationRoutes],
    ['/api/v1/platform', idpSetupRoutes],
    ['/api/v1/platform', idpPlatformRoutes],
    ['/api/v1/platform', platformAdminMemberRoutes],
    ['/api/v1/platform', idpGroupsRoutes],
    ['/api/v1/platform', platformInvitationRoutes],
    ['/api/v1/platform', accessRequestRoutes],
    ['/api/v1/platform', groupClaimsRoutes],
    // Person-only: a key gets PERSON_REQUIRED.
    ['/api/v1/platform/apple/identities', platformIdentityRoutes],
    ['/api/v1/platform/apple/identity-moves', identityMoveRoutes],
    ['/api/v1/platform', walletPlatformRoutes],
    ['/api/v1/platform', platformEntitlementsRoutes],
    ['/api/v1/platform', usagePlatformRoutes],
    ['/api/v1/platform', platformPersonalLabelsRoutes],
    ['/api/v1/platform', platformSecurityNoticeRoutes],
    ['/api/v1/platform', platformOrgSsoRoutes],
    ['/api/v1/platform', retentionPlatformRoutes],
    ['/api/v1/platform', orgClosedRoutes],
  ],
  [['/api/v1/platform', platformAppleRoutes]],
];
