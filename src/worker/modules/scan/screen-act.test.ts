import { beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';

let f: FlowKit;
beforeEach(async () => {
  f = await flowKit();
  await f.policy('low');
});

const screen = () => f.device({ deviceRole: 'customer', settings: {} });
const readAct = (d: Awaited<ReturnType<typeof screen>>, act: string, read: unknown) =>
  f.post(d, '/screen/act/read', { act, read });
const redeem = (d: Awaited<ReturnType<typeof screen>>, grant: string, act: string) =>
  f.post(d, '/screen/act', { grant, act });
const audits = (action: string, scannerId: string) =>
  first<{ n: number }>(
    f.db,
    'SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND target_id = ?',
    [action, scannerId],
  );

/** A read plus the PIN step: the grant that redeems. */
async function granted(d: Awaited<ReturnType<typeof screen>>, act: string, pin = '482913') {
  const { read } = await f.person(pin);
  const asked = await f.body<{ grant: string; needsPin?: boolean }>(await readAct(d, act, read));
  if (!asked.needsPin) return asked.grant;
  const res = await f.post(d, '/screen/act/pin', { act, grant: asked.grant, pin });
  expect(res.status).toBe(200);
  return (await f.body<{ grant: string }>(res)).grant;
}

describe('screen act grants', () => {
  it.each(['pause', 'sound', 'reload'])('authorizes %s once, bound to nobody', async (act) => {
    const d = await screen();
    const grant = await granted(d, act);
    const ok = await redeem(d, grant, act);
    expect(ok.status).toBe(200);
    expect(await f.body(ok)).toEqual({ ok: true, act });
    // nothing persists on the device
    const row = await f.bound(d);
    expect([row.staff_id, row.staff_via]).toEqual([null, null]);
    // single use
    expect((await redeem(d, grant, act)).status).toBe(400);
    expect((await audits('scan.screen.act', d.id))?.n).toBe(1);
  });

  it('a grant is for its own act only', async () => {
    const d = await screen();
    const grant = await granted(d, 'pause');
    expect((await redeem(d, grant, 'reload')).status).toBe(400);
  });

  it('a grant is for its own device only', async () => {
    const d = await screen();
    const other = await screen();
    const grant = await granted(d, 'sound');
    expect((await redeem(other, grant, 'sound')).status).toBe(400);
  });

  it('a grant expires with the sheet', async () => {
    const d = await screen();
    const grant = await granted(d, 'pause');
    f.kit.clock.advance(21_000);
    expect((await redeem(d, grant, 'pause')).status).toBe(400);
  });

  it('a read that needs the PIN cannot redeem before it', async () => {
    const d = await screen();
    const { read } = await f.person('482913');
    const asked = await f.body<{ grant: string; needsPin?: boolean }>(
      await readAct(d, 'pause', read),
    );
    expect(asked.needsPin).toBe(true);
    expect((await redeem(d, asked.grant, 'pause')).status).toBe(400);
  });

  it('a wrong PIN does not grant', async () => {
    const d = await screen();
    const { read } = await f.person('482913');
    const asked = await f.body<{ grant: string }>(await readAct(d, 'pause', read));
    const res = await f.post(d, '/screen/act/pin', {
      act: 'pause',
      grant: asked.grant,
      pin: '000000',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await redeem(d, asked.grant, 'pause')).status).toBe(400);
  });

  it('a person below the desk role is refused', async () => {
    const d = await screen();
    const { read, staffId } = await f.person('482913');
    await run(f.db, "UPDATE scan_staff SET role = 'door' WHERE id = ?", [staffId]);
    const res = await readAct(d, 'pause', read);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await audits('scan.screen.act_refused', d.id))?.n).toBeGreaterThan(0);
  });

  it('a person disabled after the read is refused at the act', async () => {
    const d = await screen();
    const { read, staffId } = await f.person('482913');
    const asked = await f.body<{ grant: string }>(await readAct(d, 'pause', read));
    const pinned = await f.body<{ grant: string }>(
      await f.post(d, '/screen/act/pin', { act: 'pause', grant: asked.grant, pin: '482913' }),
    );
    await run(f.db, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      f.kit.clock.now(),
      staffId,
    ]);
    expect((await redeem(d, pinned.grant, 'pause')).status).toBe(400);
  });

  it('is refused on a Staff device and on a monitor', async () => {
    const { read } = await f.person('482913');
    for (const role of ['scan', 'monitor'] as const) {
      const d = await f.device({ deviceRole: role });
      const res = await readAct(d, 'pause', read);
      expect(res.status, role).toBe(403);
    }
  });

  it('rejects an act outside the three', async () => {
    const d = await screen();
    const { read } = await f.person('482913');
    expect((await readAct(d, 'unpair', read)).status).toBe(422);
  });

  it('never writes the badge read, PIN or grant to the audit log or console', async () => {
    const d = await screen();
    const lines = await f.logged(async () => {
      const grant = await granted(d, 'pause');
      await redeem(d, grant, 'pause');
    });
    expect(lines.join('\n')).not.toContain('482913');
    const rows = await f.db
      .prepare('SELECT detail FROM audit_log WHERE action LIKE ?')
      .bind('scan.screen.%')
      .all();
    expect(JSON.stringify(rows.results)).not.toContain('482913');
  });

  it('two redeems at once: one succeeds', async () => {
    const d = await screen();
    const grant = await granted(d, 'pause');
    const res = await Promise.all([redeem(d, grant, 'pause'), redeem(d, grant, 'pause')]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await audits('scan.screen.act', d.id))?.n).toBe(1);
  });

  it('a role change after the read is refused at the act', async () => {
    const d = await screen();
    const { read, staffId } = await f.person('482913');
    const asked = await f.body<{ grant: string }>(await readAct(d, 'pause', read));
    const pinned = await f.body<{ grant: string }>(
      await f.post(d, '/screen/act/pin', { act: 'pause', grant: asked.grant, pin: '482913' }),
    );
    await run(
      f.db,
      "UPDATE scan_staff SET role = 'door', auth_epoch = auth_epoch + 1 WHERE id = ?",
      [staffId],
    );
    expect((await redeem(d, pinned.grant, 'pause')).status).toBe(400);
    expect((await audits('scan.screen.act', d.id))?.n).toBe(0);
  });

  it('an ended badge link is refused at the act', async () => {
    const d = await screen();
    const { read, staffId } = await f.person('482913');
    const asked = await f.body<{ grant: string }>(await readAct(d, 'pause', read));
    const pinned = await f.body<{ grant: string }>(
      await f.post(d, '/screen/act/pin', { act: 'pause', grant: asked.grant, pin: '482913' }),
    );
    await run(
      f.db,
      "UPDATE scan_staff_badges SET ended_at = ?, end_cause = 'unlinked' WHERE staff_id = ?",
      [f.kit.clock.now(), staffId],
    );
    expect((await redeem(d, pinned.grant, 'pause')).status).toBe(400);
    expect((await audits('scan.screen.act', d.id))?.n).toBe(0);
  });

  it('staff locked out: refused at the read and at the act', async () => {
    const d = await screen();
    const { read } = await f.person('482913');
    const grant = await granted(d, 'pause');
    await f.setting('scan.pinOnly', false);
    expect((await readAct(d, 'pause', read)).status).toBe(403);
    expect((await redeem(d, grant, 'pause')).status).toBe(400);
    expect((await audits('scan.screen.act', d.id))?.n).toBe(0);
  });

  it('a person above the device ceiling is refused at the read and at the act', async () => {
    const d = await screen();
    const { read } = await f.person('482913');
    const grant = await granted(d, 'pause');
    await run(f.db, "UPDATE scanners SET sign_in_ceiling = 'door' WHERE id = ?", [d.id]);
    expect((await readAct(d, 'pause', read)).status).toBe(403);
    expect((await redeem(d, grant, 'pause')).status).toBe(400);
  });

  it('a failed read is audited once', async () => {
    const d = await screen();
    const res = await readAct(d, 'pause', { code: 'nope', method: 'camera' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await audits('scan.screen.act_refused', d.id))?.n).toBe(1);
  });

  const refusalRows = (scannerId: string) =>
    first<{ n: number }>(
      f.db,
      "SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action != 'scan.screen.act'",
      [scannerId],
    );

  it('an unresolved read writes exactly one audit row', async () => {
    const d = await screen();
    await readAct(d, 'pause', { code: 'nope', method: 'camera' });
    expect((await refusalRows(d.id))?.n).toBe(1);
  });

  it('a read that cannot meet the level writes exactly one audit row', async () => {
    await f.policy('high');
    const d = await screen();
    const { read } = await f.person();
    expect((await readAct(d, 'pause', read)).status).toBe(403);
    expect((await audits('scan.screen.act_refused', d.id))?.n).toBe(1);
    expect((await refusalRows(d.id))?.n).toBe(1);
  });

  it('a sign-in fence refusal writes exactly one audit row', async () => {
    const d = await screen();
    const { read } = await f.person('482913');
    await run(f.db, "UPDATE scanners SET sign_in_ceiling = 'door' WHERE id = ?", [d.id]);
    expect((await readAct(d, 'pause', read)).status).toBe(403);
    expect((await refusalRows(d.id))?.n).toBe(1);
  });

  it('a sign-in fence refusal at the act writes exactly one audit row', async () => {
    const d = await screen();
    const grant = await granted(d, 'pause');
    await run(f.db, "UPDATE scanners SET sign_in_ceiling = 'door' WHERE id = ?", [d.id]);
    const before = (await refusalRows(d.id))?.n ?? 0;
    expect((await redeem(d, grant, 'pause')).status).toBe(400);
    expect(((await refusalRows(d.id))?.n ?? 0) - before).toBe(1);
  });

  it('a lockout refusal at the act writes exactly one audit row', async () => {
    const d = await screen();
    const grant = await granted(d, 'pause');
    await f.setting('scan.pinOnly', false);
    const before = (await refusalRows(d.id))?.n ?? 0;
    expect((await redeem(d, grant, 'pause')).status).toBe(400);
    expect(((await refusalRows(d.id))?.n ?? 0) - before).toBe(1);
  });
});
