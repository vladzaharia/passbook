import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { reviewed } from './profile-checks-fixture.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

it('cannot bypass a required check through a hidden prompt, group, value action or public kiosk', async () => {
  const f = await fixture(true, true, {}, undefined, { withRental: true });
  const { kit, tpl, pass, scanner, body, db } = f;
  const kiosk = await pairKiosk(kit, tpl, { direction: 'in' }, { mode: 'test' });
  const neighbor = await kit.scanPass(tpl, { balance: 3 }, { mode: 'test' });
  const bundle = kit.fx.ids.id();
  await run(
    db,
    `INSERT INTO bundles (id,org_id,mode,name,token,created_at) VALUES (?,?,'test','Guests',?,?)`,
    [bundle, kit.org.id, `h1:${kit.fx.ids.token()}`, kit.clock.now()],
  );
  await run(db, 'INSERT INTO bundle_passes(bundle_id,pass_id,position) VALUES (?,?,0),(?,?,1)', [
    bundle,
    neighbor.id,
    bundle,
    pass.id,
  ]);
  expect(await (await f.preflight()).json()).toMatchObject({ step: 'review' });
  kit.env.PROFILE_PROMPTS_ENABLED = '0';
  expect(await (await f.preflight()).json()).toEqual({ step: 'desk' });
  const state = () => first(db, 'SELECT personalization,version FROM passes WHERE id=?', [pass.id]);
  const original = await state();
  const act = (extra: object) =>
    kit.post(scanner.headers, '/actions', {
      ...body,
      idempotencyKey: key(),
      clientTs: kit.clock.now(),
      ...extra,
    });
  for (const actionId of ['check_in', 'take']) {
    const res = await act({ actionId });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'SCAN_PASS_CHANGED' });
  }
  const group = await act({
    group: 'bundle',
    input: { method: 'camera', code: await kit.codeOf(neighbor.id) },
  });
  expect(group.status).toBe(200);
  expect(await group.json()).toMatchObject({ kind: 'refused' });
  const unbound = await kit.post(kiosk.headers, '', { ...body.input, scanId: key() });
  expect(await unbound.json()).toEqual({ screen: 'see_desk' });
  const lobby = await pairKiosk(kit, tpl, { direction: 'in' }, { mode: 'test' });
  await run(
    db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
    [lobby.id, scanner.id],
  );
  const publicScan = await kit.post(lobby.headers, '', { ...body.input, scanId: key() });
  expect(publicScan.status).toBe(409);
  expect(await publicScan.json()).toMatchObject({ code: 'PROFILE_REVIEW_REQUIRED' });
  expect(await state()).toEqual(original);
  expect(
    await first(db, "SELECT id FROM scans WHERE pass_id IN (?,?) AND outcome='ok'", [
      pass.id,
      neighbor.id,
    ]),
  ).toBeNull();
  expect(
    await first(db, 'SELECT pass_id FROM scan_gates WHERE pass_id IN (?,?)', [
      pass.id,
      neighbor.id,
    ]),
  ).toBeNull();
  expect(
    await first(db, 'SELECT id FROM profile_access_events WHERE pass_id=?', [pass.id]),
  ).toBeNull();
  const other = await act({
    input: { method: 'camera', code: await kit.codeOf(neighbor.id) },
    actionId: 'take',
  });
  expect(await other.json()).toMatchObject({ kind: 'ok', value: { before: 3, after: 2 } });
});

it('cannot reopen a protected visit or erase the view using ordinary undo after the check is switched off', async () => {
  const f = await reviewed();
  expect((await f.outcome()).status).toBe(200);
  const saved = await (await f.act()).json<{ kind: string; scanId: string }>();
  expect(saved.kind).toBe('ok');
  f.kit.env.PROFILE_VIEWS_ENABLED = '0';
  const undo = await f.kit.post(f.scanner.headers, `/scans/${saved.scanId}/undo`, {
    idempotencyKey: key(),
  });
  expect([403, 404, 409]).toContain(undo.status);
  expect(
    await first(f.db, 'SELECT outcome,undone_by FROM scans WHERE id=?', [saved.scanId]),
  ).toEqual({ outcome: 'ok', undone_by: null });
  expect(
    await first(f.db, 'SELECT count(*) n FROM profile_access_events WHERE pass_id=?', [f.pass.id]),
  ).toEqual({ n: 1 });
  expect(
    await (await f.preflight(f.scanner.headers, { ...f.body, idempotencyKey: key() })).json(),
  ).toEqual({ step: 'desk' });
});
