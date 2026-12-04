import { describe, expect, it, vi } from 'vitest';
import { createFakeIdp } from '../../../../test/helpers/fake-idp.ts';
import { AppError } from '../../platform/errors.ts';
import type { Logger } from '../../platform/log.ts';
import { idpClient, idpConfigured } from './client.ts';
import { idpCodeOf, idpReasonOf, IDP_UNAVAILABLE_MESSAGE as UNAVAILABLE } from './errors.ts';
import { IDP_CODES, type SetupCtx, type WriteCtx } from './types.ts';

const ctx: WriteCtx = { ref: 'r', reason: 'test', actor: { kind: 'system', job: 'test' } };
const setup: SetupCtx = { ...ctx, dryRun: false };

// Every code the binding sends (design 5.10) and what a caller sees.
const MAP: [string, string, number, string][] = [
  ['IDP_AUTH', 'IDP_UNAVAILABLE', 503, UNAVAILABLE],
  ['IDP_UPSTREAM', 'IDP_UNAVAILABLE', 503, UNAVAILABLE],
  ['IDP_UNSAFE_CONFIG', 'IDP_UNAVAILABLE', 503, UNAVAILABLE],
  ['IDP_MISCONFIGURED', 'IDP_UNAVAILABLE', 503, UNAVAILABLE],
  ['IDP_DRIFT', 'IDP_DRIFT', 503, 'Polaris ID changed while saving. Check and try again.'],
  ['IDP_BREAKER', 'IDP_UNAVAILABLE', 503, UNAVAILABLE],
  ['IDP_BUDGET', 'IDP_BUDGET', 429, 'Too many Polaris ID changes today. Try again tomorrow.'],
  ['IDP_REFUSED', 'IDP_REFUSED', 403, 'Polaris ID refused this change. Ask the PassBook owner.'],
  ['IDP_NOT_FOUND', 'IDP_CONFLICT', 409, 'Polaris ID changed. Try again.'],
  ['IDP_CONFLICT', 'IDP_CONFLICT', 409, 'Polaris ID changed. Try again.'],
  ['IDP_CLIENT', 'IDP_CLIENT', 409, "PassBook's Polaris ID app needs a change first. Check setup."],
  [
    'IDP_SCIM_FOREIGN',
    'IDP_SCIM_FOREIGN',
    409,
    'Polaris ID sends users somewhere other than PassBook. Ask the PassBook owner.',
  ],
  ['IDP_FROZEN', 'IDP_FROZEN', 503, 'Polaris ID changes are paused. Ask the PassBook owner.'],
  ['IDP_NOT_MANAGED', 'IDP_NOT_MANAGED', 409, "PassBook doesn't manage this Polaris ID account."],
  ['IDP_IN_USE', 'IDP_IN_USE', 409, 'This group still has members or apps.'],
  ['IDP_SOMETHING_NEW', 'IDP_UNAVAILABLE', 503, UNAVAILABLE],
];

describe('idpClient', () => {
  it('covers every binding code', () => {
    const mapped = new Set(MAP.map(([from]) => from));
    for (const code of IDP_CODES) expect(mapped.has(code), code).toBe(true);
  });

  it.each(MAP)('maps %s', async (fromBinding, code, status, message) => {
    const idp = createFakeIdp();
    idp.failNext(fromBinding);
    const err = await idpClient({ IDP: idp.binding })
      .createSignup({ kind: 'member' }, ctx)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code, status, message });
    expect(String((err as Error).message)).not.toContain('fake binding failure');
  });

  it('logs IDP_BREAKER as an error with its code', async () => {
    const error = vi.fn();
    const idp = createFakeIdp();
    idp.failNext('IDP_BREAKER');
    await idpClient({ IDP: idp.binding }, { error } as unknown as Logger)
      .lookup('s')
      .catch(() => undefined);
    expect(error).toHaveBeenCalledWith('idp.breaker', { code: 'IDP_BREAKER' });
  });

  it('keeps the binding code behind every mapped error', async () => {
    for (const code of IDP_CODES) {
      const idp = createFakeIdp();
      idp.failNext(code);
      const err = await idpClient({ IDP: idp.binding })
        .lookup('s')
        .catch((e: unknown) => e);
      expect(idpCodeOf(err), code).toBe(code);
    }
    expect(idpCodeOf(new Error('socket closed'))).toBeNull();
  });

  it('logs unclassified failures with their code', async () => {
    const error = vi.fn();
    const log = { error } as unknown as Logger;
    const idp = createFakeIdp();
    idp.failNext('IDP_DRIFT');
    await idpClient({ IDP: idp.binding }, log)
      .lookup('s')
      .catch(() => undefined);
    const rpc = { health: () => Promise.reject(new Error('socket closed')) };
    await idpClient({ IDP: rpc }, log)
      .health()
      .catch(() => undefined);
    expect(error).toHaveBeenCalledWith('idp.unavailable', { code: 'IDP_DRIFT' });
    expect(error).toHaveBeenCalledWith('idp.unavailable', { code: 'IDP_UNKNOWN' });
  });

  it('defaults features to none against an older binding', async () => {
    const rpc = { health: () => Promise.resolve({ ok: true }) };
    const h = await idpClient({ IDP: rpc }).health();
    expect(h.features).toEqual({ protectedMembers: false });
    expect(h.features.protectedMembers).toBe(false);
  });

  it('hides an unclassified failure behind IDP_UNAVAILABLE', async () => {
    const rpc = { health: () => Promise.reject(new Error('socket closed')) };
    await expect(idpClient({ IDP: rpc }).health()).rejects.toMatchObject({
      code: 'IDP_UNAVAILABLE',
      status: 503,
      message: UNAVAILABLE,
    });
  });

  it('treats a missing binding as unavailable for every method', async () => {
    const client = idpClient({});
    expect(idpConfigured({})).toBe(false);
    expect(idpConfigured({ IDP: createFakeIdp().binding })).toBe(true);
    const calls = [
      client.health(),
      client.createSignup({ kind: 'member' }, ctx),
      client.deleteSignup('t', ctx),
      client.proveSignup(['t']),
      client.findByVerifiedEmail('a@b.c', ctx),
      client.lookup('s'),
      client.apply('s', { add: ['console'] }, ctx),
      client.setDisabled('s', true, ctx),
      client.groups(),
      client.createGroup('crew', 'Crew', ctx),
      client.ensureRoleGroup('support', ctx),
      client.updateGroup('g:crew', { friendlyName: 'Crew' }, ctx),
      client.deleteGroup('crew', ctx),
      client.claims({ subject: 's' }),
      client.setClaims({ subject: 's' }, { passbook_x: null }, ctx),
      client.snapshot(ctx),
      client.freeze('why', ctx),
      client.calls(0),
      client.setupStatus(),
      client.placeRoleGroups(setup),
      client.allowClientGroups(setup),
      client.restrictClient(setup),
      client.setClientLogo(setup),
      client.ensureScim('t', setup),
      client.syncScim(setup),
    ];
    for (const call of calls)
      await expect(call).rejects.toMatchObject({ code: 'IDP_UNAVAILABLE', status: 503 });
  });

  it('passes results through', async () => {
    const idp = createFakeIdp();
    const client = idpClient({ IDP: idp.binding });
    const signup = await client.createSignup({ kind: 'developer' }, ctx);
    if ('dryRun' in signup) throw new Error('expected a signup');
    expect(await client.proveSignup([signup.tokenId])).toBeNull();
    idp.completeSignup(signup.tokenId, 'sub-1');
    expect(await client.proveSignup([signup.tokenId])).toMatchObject({ subject: 'sub-1' });
    expect(await client.apply('sub-1', { remove: ['developer'] }, ctx)).toMatchObject({
      removed: ['developer'],
    });
  });

  it('passes setup reasons through unchanged', async () => {
    const idp = createFakeIdp();
    const client = idpClient({ IDP: idp.binding });
    const err = await client.restrictClient(setup).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'IDP_CLIENT', status: 409 });
    expect(idpReasonOf(err)).toBe('client_lockout');
    expect(idpReasonOf(new Error('IDP_CLIENT: Polaris ID said no.'))).toBeNull();
    await client.placeRoleGroups(setup);
    idp.setup.client.ours = false;
    expect(idpReasonOf(await client.allowClientGroups(setup).catch((e: unknown) => e))).toBe(
      'client_not_ours',
    );
  });

  it('maps a missing SCIM connection to its own not-found error, not a retry', async () => {
    const idp = createFakeIdp();
    idp.setup.client.restricted = true;
    const client = idpClient({ IDP: idp.binding });
    const err = await client.syncScim(setup).catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: 'IDP_SCIM_MISSING',
      status: 404,
      message: 'Polaris ID has no user sync for PassBook yet. Set it up first.',
    });
    expect(idpReasonOf(err)).toBe('no_scim_provider');
    expect(idpCodeOf(err)).toBe('IDP_NOT_FOUND');
  });
});
