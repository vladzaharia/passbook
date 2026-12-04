import { UnavailableError } from '../../platform/errors.ts';
import type { Logger } from '../../platform/log.ts';
import { IDP_UNAVAILABLE_MESSAGE, mapIdpError } from './errors.ts';
import type { IdpHealth, IdpRpc } from './types.ts';

// Callers pass any env (tests build partial ones), so the `IDP` binding is read structurally rather than from the generated type.
const bindingOf = (env: object): IdpRpc | undefined => (env as { IDP?: IdpRpc }).IDP;

/** True when the binding exists. Before the binding is deployed it does not, and the feature stays hidden. */
export const idpConfigured = (env: object): boolean => bindingOf(env) !== undefined;

/** An older binding's health lacks `setupBlock`, `signup` and `client`: Set up fails closed on `binding_outdated`. */
export const BINDING_OUTDATED = 'binding_outdated';
export function normaliseHealth(h: IdpHealth): IdpHealth {
  const old = !Array.isArray((h as Partial<IdpHealth>).setupBlock);
  return {
    ...h,
    setupBlock: old ? [BINDING_OUTDATED] : h.setupBlock,
    signup: h.signup ?? null,
    client: h.client ?? null,
    features: h.features ?? { protectedMembers: false },
  };
}

/** Typed wrapper over the `IDP` service binding. Every failure is an AppError; a missing binding is `IDP_UNAVAILABLE`. */
export function idpClient(env: object, log?: Logger): IdpRpc {
  const rpc = bindingOf(env);
  const call = async <T>(run: (r: IdpRpc) => Promise<T>): Promise<T> => {
    if (!rpc) throw new UnavailableError(IDP_UNAVAILABLE_MESSAGE, 'IDP_UNAVAILABLE');
    try {
      return await run(rpc);
    } catch (error) {
      throw mapIdpError(error, log);
    }
  };
  return {
    health: () => call(async (r) => normaliseHealth(await r.health())),
    groups: () => call((r) => r.groups()),
    createGroup: (key, friendlyName, ctx) => call((r) => r.createGroup(key, friendlyName, ctx)),
    ensureRoleGroup: (role, ctx) => call((r) => r.ensureRoleGroup(role, ctx)),
    updateGroup: (target, patch, ctx) => call((r) => r.updateGroup(target, patch, ctx)),
    deleteGroup: (key, ctx) => call((r) => r.deleteGroup(key, ctx)),
    claims: (owner) => call((r) => r.claims(owner)),
    setClaims: (owner, changes, ctx) => call((r) => r.setClaims(owner, changes, ctx)),
    createSignup: (spec, ctx) => call((r) => r.createSignup(spec, ctx)),
    deleteSignup: (tokenId, ctx) => call((r) => r.deleteSignup(tokenId, ctx)),
    proveSignup: (tokenIds, opts) => call((r) => r.proveSignup(tokenIds, opts)),
    findByVerifiedEmail: (email, ctx) => call((r) => r.findByVerifiedEmail(email, ctx)),
    lookup: (subject, opts) => call((r) => r.lookup(subject, opts)),
    apply: (subject, delta, ctx) => call((r) => r.apply(subject, delta, ctx)),
    setDisabled: (subject, disabled, ctx) => call((r) => r.setDisabled(subject, disabled, ctx)),
    setProtectedMember: (subject, role, member, ctx) =>
      call((r) => r.setProtectedMember(subject, role, member, ctx)),
    snapshot: (ctx) => call((r) => r.snapshot(ctx)),
    freeze: (reason, ctx) => call((r) => r.freeze(reason, ctx)),
    calls: (since, afterId) => call((r) => r.calls(since, afterId)),
    setupStatus: (opts) => call((r) => r.setupStatus(opts)),
    placeRoleGroups: (ctx) => call((r) => r.placeRoleGroups(ctx)),
    allowClientGroups: (ctx) => call((r) => r.allowClientGroups(ctx)),
    restrictClient: (ctx) => call((r) => r.restrictClient(ctx)),
    setClientLogo: (ctx) => call((r) => r.setClientLogo(ctx)),
    ensureScim: (token, ctx) => call((r) => r.ensureScim(token, ctx)),
    syncScim: (ctx) => call((r) => r.syncScim(ctx)),
    ensureSignupSettings: (ctx) => call((r) => r.ensureSignupSettings(ctx)),
  };
}
