import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { sunKeyset } from '../scan/sun-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./program-relay.ts', async (orig) => {
  const m = await orig<typeof import('./program-relay.ts')>();
  return { ...m, scannerProgramAuthority: vi.fn(m.scannerProgramAuthority) };
});

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});

describe('first keying (blank) by caller', () => {
  it.each([['nfc:program'], ['nfc:keys'], ['nfc:program', 'nfc:read']])(
    'an org key with %s is accepted',
    async (...scopes) => {
      const r = await h.call(
        (await h.key(scopes)).headers,
        '/tag-programs',
        await h.hello(h.sim(), 'usb'),
      );
      expect(r.status, await r.clone().text()).toBe(200);
      expect(await h.relayOf()).toEqual({ platform: 'api', transport: 'usb' });
    },
  );

  it.each([['nfc:read'], ['nfc:write'], ['scanning:write'], ['scanning:admin']])(
    'an org key with only %s is refused',
    async (...scopes) => {
      const before = await h.programCount();
      const r = await h.call(
        (await h.key(scopes)).headers,
        '/tag-programs',
        await h.hello(h.sim(), 'usb'),
      );
      expect(r.status).toBe(403);
      expect(await h.programCount()).toBe(before);
    },
  );

  it('a scanner cookie is refused blank', async () => {
    const d = await h.device({ report: 'ios' });
    const before = await h.programCount();
    await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb')), 'blank');
    expect(await h.programCount()).toBe(before);
  });

  it('an admin app session with no managed setup is refused', async () => {
    const before = await h.programCount();
    const headers = { ...h.f.kit.admin(), 'x-passbook-scan-admin': '1' };
    await h.device({ staff: null, report: 'ios' });
    const r = await h.start(headers, { ...(await h.hello(h.sim(), 'usb')), scope: h.scope });
    await h.refuses(r, 'device');
    expect(await h.programCount()).toBe(before);
  });

  it('an app session on the key route is refused', async () => {
    const r = await h.call(h.f.kit.admin(), '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(r.status).toBeGreaterThanOrEqual(401);
    expect(r.status).toBeLessThan(500);
  });

  it("another org's nfc:program key finds nothing of this org's program", async () => {
    const id = await h.started();
    const other = await h.f.org();
    const foreign = await makeApiKey(h.f.kit.fx, {
      orgId: other.org.id,
      scopes: ['nfc:program'],
      mode: 'live',
      expiresAt: h.f.kit.clock.now() + 86_400_000,
    });
    const theirs = await sunKeyset(h.f.kit, other.org.id, { perTag: true });
    await run(
      h.f.kit.env.DB,
      'INSERT INTO api_key_keysets (key_id, keyset_id, created_at) VALUES (?, ?, ?)',
      [foreign.id, theirs.id, h.f.kit.clock.now()],
    );
    const r = await h.call(foreign.headers, `/tag-programs/${id}/auth`, {
      responses: ['00'.repeat(16)],
    });
    expect(r.status).toBe(404);
  });

  it('a test-mode nfc:program key is refused', async () => {
    const test = await h.key(['nfc:program'], { mode: 'test' });
    await h.refuses(
      await h.call(test.headers, '/tag-programs', await h.hello(h.sim(), 'usb')),
      'key',
    );
  });
});

describe('a station key reaches one keyset', () => {
  async function otherKeyset() {
    const other = await sunKeyset(h.f.kit, h.f.kit.org.id, { perTag: true });
    await run(h.f.kit.env.DB, 'UPDATE nfc_tag_keysets SET programmable = 1 WHERE id = ?', [
      other.id,
    ]);
    return other.id;
  }

  it('an nfc:program key refuses another keyset with a stable code', async () => {
    const station = await h.key(['nfc:program']);
    const before = await h.programCount();
    const r = await h.call(station.headers, '/tag-programs', {
      ...(await h.hello(h.sim(), 'usb')),
      keysetId: await otherKeyset(),
    });
    expect(r.status).toBe(409);
    expect((await h.problem(r)).code).toBe('KEYSET_NOT_PROGRAMMABLE');
    expect(await h.programCount()).toBe(before);
  });

  it('an nfc:program key with no keysetId programs on its own keyset', async () => {
    await otherKeyset();
    const r = await h.call(
      (await h.key(['nfc:program'])).headers,
      '/tag-programs',
      await h.hello(h.sim(), 'usb'),
    );
    expect(r.status, await r.clone().text()).toBe(200);
  });

  it('an nfc:program key with no binding is refused', async () => {
    const unbound = await h.key(['nfc:program'], {}, null);
    await h.refuses(
      await h.call(unbound.headers, '/tag-programs', await h.hello(h.sim(), 'usb')),
      'key',
    );
  });

  it('an nfc:keys key stays unbound', async () => {
    const r = await h.call((await h.key(['nfc:keys'])).headers, '/tag-programs', {
      ...(await h.hello(h.sim(), 'usb')),
      keysetId: await otherKeyset(),
    });
    expect(r.status, await r.clone().text()).toBe(200);
  });
});
