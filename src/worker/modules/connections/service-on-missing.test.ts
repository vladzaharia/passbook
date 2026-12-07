import { beforeEach, describe, expect, it } from 'vitest';
import { ValidationError } from '../../platform/errors.ts';
import { getConnection } from './repo.ts';
import * as service from './service.ts';
import { demoInput, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
});

const base = { baseUrl: 'https://api.example.com/v1' };
const list = { ...base, list: { path: '/members', listing: 'feed' } };
const withFlag = { ...base, list: { path: '/members', deletedPointer: '/gone' } };

const input = (over: Record<string, unknown>) =>
  demoInput(kit, { connectorType: 'http-json', name: 'Members', config: list, ...over } as never);

describe('create with a removal policy the list cannot honour', () => {
  it.each([
    ['flag', 'poll'],
    ['void', 'poll'],
    ['flag', 'manual'],
    ['void', 'manual'],
  ] as const)('refuses %s in %s mode with ON_MISSING_UNSUPPORTED', async (onMissing, mode) => {
    const error = await service
      .create(kit.sctx, kit.actor, input({ onMissing, mode }))
      .catch((e) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ code: 'ON_MISSING_UNSUPPORTED', status: 422 });
  });

  it('accepts it with a deleted flag and in webhook mode', async () => {
    const flagged = await service.create(
      kit.sctx,
      kit.actor,
      input({ config: withFlag, onMissing: 'void' }),
    );
    expect(flagged.onMissing).toBe('void');
    const hooked = await service.create(
      kit.sctx,
      kit.actor,
      input({ mode: 'webhook', onMissing: 'flag' }),
    );
    expect(hooked.onMissing).toBe('flag');
  });

  it('accepts void in hybrid mode', async () => {
    const hybrid = await service.create(
      kit.sctx,
      kit.actor,
      input({ mode: 'hybrid', onMissing: 'void' }),
    );
    expect(hybrid.onMissing).toBe('void');
  });

  it('stores keep when onMissing is omitted, and flag where removals are visible', async () => {
    expect((await service.create(kit.sctx, kit.actor, input({}))).onMissing).toBe('keep');
    expect((await service.create(kit.sctx, kit.actor, input({ config: withFlag }))).onMissing).toBe(
      'flag',
    );
  });
});

describe('update with a removal policy the list cannot honour', () => {
  const made = (over: Record<string, unknown> = {}) =>
    service.create(kit.sctx, kit.actor, input({ config: withFlag, onMissing: 'void', ...over }));

  it('refuses a patch of onMissing, config or mode that leaves the trio unsupported', async () => {
    const c = await made();
    const to = (patch: Record<string, unknown>) =>
      service.update(kit.sctx, kit.actor, c.id, patch as never).catch((e) => e);
    expect(await to({ config: list })).toMatchObject({ code: 'ON_MISSING_UNSUPPORTED' });
    const k = await made({ config: list, onMissing: 'keep', name: 'Keep' });
    const toK = (patch: Record<string, unknown>) =>
      service.update(kit.sctx, kit.actor, k.id, patch as never).catch((e) => e);
    expect(await toK({ onMissing: 'flag' })).toMatchObject({ code: 'ON_MISSING_UNSUPPORTED' });
    expect(await toK({ onMissing: 'void', mode: 'webhook' })).toMatchObject({ onMissing: 'void' });
  });

  it('accepts a patch to hybrid and refuses a switch from webhook or hybrid to poll', async () => {
    const hooked = await made({ config: list, mode: 'webhook', name: 'Hooked' });
    const hybrid = await made({ config: list, mode: 'hybrid', name: 'Hybrid' });
    const to = (id: string, patch: Record<string, unknown>) =>
      service.update(kit.sctx, kit.actor, id, patch as never).catch((e) => e);
    expect(await to(hooked.id, { mode: 'hybrid' })).toMatchObject({ onMissing: 'void' });
    expect(await to(hooked.id, { mode: 'poll' })).toMatchObject({
      code: 'ON_MISSING_UNSUPPORTED',
      status: 422,
    });
    expect(await to(hybrid.id, { mode: 'poll' })).toMatchObject({
      code: 'ON_MISSING_UNSUPPORTED',
      status: 422,
    });
  });

  it('lets an unrelated edit of an old row save', async () => {
    const c = await made();
    await kit.env.DB.prepare('UPDATE connections SET config = ? WHERE id = ?')
      .bind(JSON.stringify(list), c.id)
      .run();
    const renamed = await service.update(kit.sctx, kit.actor, c.id, { name: 'Renamed' } as never);
    expect(renamed.name).toBe('Renamed');
    expect((await getConnection(kit.env.DB, c.id))?.onMissing).toBe('void');
  });
});
