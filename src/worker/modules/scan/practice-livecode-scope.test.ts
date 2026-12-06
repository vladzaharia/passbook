import { describe, expect, it } from 'vitest';
import { makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { body, counts, setup } from './practice-livecode-test-fixtures.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';

setupPairingAuthorityFixture();

const REFUSALS = ['lc_old', 'lc_static', 'lc_kind'];
const camera = (code: string) => ({ code, method: 'camera' });

async function attach(scannerId: string, sessionId: string, orgId: string) {
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     VALUES (?,?,?,'test','phone','phone','{}')`,
    [scannerId, sessionId, orgId],
  );
}

const reasonOf = async (res: Response) => ((await res.json()) as { reason?: string }).reason;

describe('LiveCode practice forcing stays on the Test mirror device', () => {
  it('a Test device in another org gets test_pass, never a forced reason', async () => {
    const { codes } = await setup();
    const other = await makeOrg(kit.fx);
    const device = await makeScanner(kit.fx, { orgId: other.id, mode: 'test' });
    await run(
      kit.env.DB,
      `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
       SELECT 'other-org-test',?,'test','Other',status,accepts,settings,time_zone,1,1
       FROM scanning_sessions WHERE mode='test' LIMIT 1`,
      [other.id],
    );
    await attach(device.id, 'other-org-test', other.id);
    for (const p of REFUSALS) {
      const res = await kit.post(
        device.headers,
        '/resolve',
        body(camera(codes.get(p)?.code ?? '')),
      );
      expect(await reasonOf(res)).not.toMatch(/code_expired|rolling_static|code_not_accepted/);
    }
  });

  it('a Test device in another Test session of the same org is not forced', async () => {
    const { codes } = await setup();
    await run(
      kit.env.DB,
      `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
       SELECT 'other-test',org_id,'test','Other',status,accepts,settings,time_zone,1,1
       FROM scanning_sessions WHERE mode='test' LIMIT 1`,
    );
    const device = await kit.scanner({ mode: 'test' });
    await attach(device.id, 'other-test', kit.org.id);
    for (const p of REFUSALS) {
      const res = await kit.post(
        device.headers,
        '/resolve',
        body(camera(codes.get(p)?.code ?? '')),
      );
      expect(await reasonOf(res)).not.toMatch(/code_expired|rolling_static|code_not_accepted/);
    }
  });

  it('an admin console actor and a terminal are not forced', async () => {
    const { codes, testSessionId } = await setup();
    const admin = await kit.post(
      kit.admin(),
      '/resolve',
      body(camera(codes.get('lc_old')?.code ?? '')),
    );
    expect(await reasonOf(admin)).not.toBe('code_expired');
    const terminal = await makeScanner(kit.fx, {
      orgId: kit.org.id,
      mode: 'test',
      kind: 'terminal',
    });
    await attach(terminal.id, testSessionId, kit.org.id);
    const res = await kit.post(
      terminal.headers,
      '/resolve',
      body(camera(codes.get('lc_old')?.code ?? '')),
    );
    expect(await reasonOf(res)).not.toBe('code_expired');
  });

  it('a voided practice pass and a typed code take the normal path', async () => {
    const { device, codes } = await setup();
    const typed = await kit.post(device.headers, '/actions', {
      ...body({ code: codes.get('lc_old')?.code ?? '', method: 'manual' }),
      actionId: 'auto',
    });
    expect(await reasonOf(typed)).not.toBe('code_expired');
    await run(kit.env.DB, `UPDATE scan_practice_passes SET voided_at=1 WHERE persona_id='lc_old'`);
    const before = await counts();
    const voided = await kit.post(device.headers, '/actions', {
      ...body(camera(codes.get('lc_old')?.code ?? '')),
      actionId: 'auto',
    });
    expect(await reasonOf(voided)).not.toBe('code_expired');
    expect((await counts()).scans).toBeGreaterThan(before.scans ?? 0);
    expect(await first(kit.env.DB, 'SELECT 1 x FROM scans LIMIT 1')).not.toBeNull();
  });

  it('a pass with a rolling row is not forced', async () => {
    const { device, codes } = await setup();
    await run(
      kit.env.DB,
      `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
       SELECT id, org_id, mode, 1, 'iv', 'dek', 'ct', 1, 'h1:lc-old', 600, 1 FROM passes WHERE id = ?`,
      [codes.get('lc_old')?.id ?? ''],
    );
    const res = await kit.post(
      device.headers,
      '/resolve',
      body(camera(codes.get('lc_old')?.code ?? '')),
    );
    expect(await reasonOf(res)).not.toBe('code_expired');
  });

  it('an API-key caller is not forced', async () => {
    const { codes } = await setup();
    const res = await kit.post(
      kit.fake.apiKey({ orgId: kit.org.id, scopes: ['scans:write'], mode: 'test' }),
      '/resolve',
      body(camera(codes.get('lc_old')?.code ?? '')),
    );
    expect(await reasonOf(res)).not.toBe('code_expired');
  });
});
