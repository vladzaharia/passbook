import {
  CompleteGoogleManagedIssuerSchema,
  GoogleIssuerRetiredSchema,
  GoogleIssuerRetireParamsSchema,
  GoogleManagedIssuerRequestSchema,
  GoogleManagedStatusQuerySchema,
} from '../../../shared/contracts/wallet-google-issuers.ts';
import {
  GoogleIssuerRunSchema,
  GoogleManagedOrgParamsSchema,
  GoogleManagedStatusSchema,
  GoogleSharedIssuerInfoSchema,
  GoogleSharedIssuerSchema,
  ShareGoogleIssuerSchema,
  WalletCredentialIdParamsSchema,
  WalletCredentialKeyRotationSchema,
} from '../../../shared/contracts/wallet-providers.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { ConflictError, UnauthenticatedError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg, keyOrgNotFound } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { byUserOf } from '../idp/actor.ts';
import { authOf } from '../passes/http.ts';
import {
  managedIssuerStatus,
  requestManagedIssuer,
  retireManagedIssuer,
} from './google-managed-service.ts';
import { completeManualIssuer } from './issuer-complete.ts';
import { startManagedIssuer } from './issuer-provision.ts';
import { startKeyRotation } from './sa-key-rotation.ts';
import { sharedIssuerInfo, shareGoogleIssuer } from './shared-issuer.ts';

const sessionOf = (c: Parameters<typeof authOf>[0]) => {
  const auth = authOf(c);
  if (auth.kind !== 'session') throw new UnauthenticatedError();
  return auth;
};

/** The person recorded as creator (a key's is the person who minted it), and the key that acted, if any. */
const issuerBy = async (c: Parameters<typeof platformActorOf>[0]) => {
  const by = platformActorOf(c, { scope: 'platform:wallet' });
  return { createdBy: await byUserOf(c.env.DB, by), keyId: by.keyId };
};
const keyOf = ({ keyId }: { keyId: string | null }) => (keyId ? { keyId } : {});

/** Mounted inside the org wallet routes (`/api/v1/orgs`, tenant session). */
export const googleManagedOrgRoutes = createRouter();

/** Mounted beside them with no session guard: a Live `identities:write` key may ask for the issuer too. */
export const googleManagedStartRoutes = createRouter();

register(
  googleManagedStartRoutes,
  'wallet credentials',
  {
    method: 'post',
    path: '/{orgId}/wallet-accounts/google/managed',
    summary: 'Ask PassBook for a managed Google issuer',
    params: GoogleManagedOrgParamsSchema,
    body: GoogleManagedIssuerRequestSchema,
    response: GoogleIssuerRunSchema,
    status: 202,
    auth: {
      scope: 'identities:write',
      capability: 'org:manage',
      feature: 'identity.managed',
      stepUp: { maxAgeSec: STEP_UP_SECONDS },
    },
  },
  async (c) =>
    c.json(
      await requestManagedIssuer(
        serviceContext(c),
        authOf(c),
        c.req.valid('param').orgId,
        c.req.valid('json').brandId ?? null,
      ),
      202,
    ),
);

register(
  googleManagedStartRoutes,
  'wallet credentials',
  {
    method: 'post',
    path: '/{orgId}/wallet-accounts/google/{credentialId}/retire',
    summary: 'Retire a managed Google issuer for good',
    params: GoogleIssuerRetireParamsSchema,
    response: GoogleIssuerRetiredSchema,
    auth: {
      scope: 'identities:write',
      capability: 'org:manage',
      stepUp: { maxAgeSec: STEP_UP_SECONDS },
    },
  },
  async (c) => {
    const { orgId, credentialId } = c.req.valid('param');
    return c.json(await retireManagedIssuer(serviceContext(c), authOf(c), orgId, credentialId));
  },
);

register(
  googleManagedOrgRoutes,
  'wallet credentials',
  {
    method: 'get',
    path: '/{orgId}/wallet-accounts/google/managed',
    summary: 'Read the latest managed Google issuer run',
    params: GoogleManagedOrgParamsSchema,
    query: GoogleManagedStatusQuerySchema,
    response: GoogleManagedStatusSchema,
  },
  async (c) =>
    c.json(
      await managedIssuerStatus(
        serviceContext(c),
        sessionOf(c),
        c.req.valid('param').orgId,
        c.req.valid('query').brandId ?? null,
      ),
    ),
);

register(
  googleManagedOrgRoutes,
  'wallet credentials',
  {
    method: 'post',
    path: '/{orgId}/wallet-accounts/google/shared',
    summary: "Connect your Google issuer through PassBook's service account",
    params: GoogleManagedOrgParamsSchema,
    body: ShareGoogleIssuerSchema,
    response: GoogleSharedIssuerSchema,
  },
  async (c) =>
    c.json(
      await shareGoogleIssuer(
        serviceContext(c),
        sessionOf(c),
        c.req.valid('param').orgId,
        c.req.valid('json').issuerId,
      ),
    ),
);

register(
  googleManagedOrgRoutes,
  'wallet credentials',
  {
    method: 'get',
    path: '/{orgId}/wallet-accounts/google/shared',
    summary: "Read PassBook's service-account address for sharing an issuer",
    params: GoogleManagedOrgParamsSchema,
    response: GoogleSharedIssuerInfoSchema,
  },
  async (c) =>
    c.json(await sharedIssuerInfo(serviceContext(c), sessionOf(c), c.req.valid('param').orgId)),
);

/** Mounted inside the platform wallet routes (`/api/v1/platform`); each route declares its own access. */
export const googleManagedPlatformRoutes = createRouter();

register(
  googleManagedPlatformRoutes,
  'wallet platform',
  {
    method: 'post',
    auth: { platform: 'platform:wallet', key: true },
    path: '/orgs/{orgId}/wallet-accounts/google/managed',
    summary: 'Start a managed Google issuer for an organization',
    params: GoogleManagedOrgParamsSchema,
    body: GoogleManagedIssuerRequestSchema,
    response: GoogleIssuerRunSchema,
    status: 202,
  },
  async (c) => {
    const by = await issuerBy(c);
    await assertKeyMayReadOrg(
      serviceContext(c),
      c.var.auth,
      c.req.valid('param').orgId,
      keyOrgNotFound,
    );
    return c.json(
      (
        await startManagedIssuer(serviceContext(c), {
          orgId: c.req.valid('param').orgId,
          brandId: c.req.valid('json').brandId ?? null,
          createdBy: by.createdBy,
          ...keyOf(by),
        })
      ).run,
      202,
    );
  },
);

register(
  googleManagedPlatformRoutes,
  'wallet platform',
  {
    method: 'post',
    auth: { platform: 'platform:wallet', key: true },
    path: '/orgs/{orgId}/wallet-accounts/google/managed/complete',
    summary: 'Finish a parked managed Google issuer with an issuer id made in the console',
    params: GoogleManagedOrgParamsSchema,
    body: CompleteGoogleManagedIssuerSchema,
    response: GoogleIssuerRunSchema,
    status: 202,
  },
  async (c) => {
    const by = await issuerBy(c);
    await assertKeyMayReadOrg(
      serviceContext(c),
      c.var.auth,
      c.req.valid('param').orgId,
      () =>
        new ConflictError(
          'No issuer is waiting for this organization.',
          'WALLET_ISSUER_NOT_WAITING',
        ),
    );
    return c.json(
      await completeManualIssuer(serviceContext(c), {
        orgId: c.req.valid('param').orgId,
        brandId: c.req.valid('json').brandId ?? null,
        issuerId: c.req.valid('json').issuerId,
        adminId: by.createdBy,
        ...keyOf(by),
      }),
      202,
    );
  },
);

register(
  googleManagedPlatformRoutes,
  'wallet platform',
  {
    method: 'post',
    // Rotating a service-account key replaces what signs for Google Wallet: a recent sign-in.
    auth: { platform: 'platform:wallet', key: true, stepUp: { maxAgeSec: STEP_UP_SECONDS } },
    path: '/wallet-credentials/{id}/rotate-key',
    summary: "Rotate a platform Google credential's service-account key now",
    params: WalletCredentialIdParamsSchema,
    response: WalletCredentialKeyRotationSchema,
    status: 202,
  },
  async (c) => {
    const by = await issuerBy(c);
    const { runId } = await startKeyRotation(serviceContext(c), {
      credentialId: c.req.valid('param').id,
      createdBy: by.createdBy,
      ...keyOf(by),
    });
    return c.json({ runId }, 202);
  },
);
