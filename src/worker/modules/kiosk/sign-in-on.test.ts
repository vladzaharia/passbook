import { beforeAll, describe, expect, it } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { run } from '../../platform/db.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN, kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { makeHelpSession } from '../scan/help-raise-test-fixtures.ts';
import { codeOf } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
});

/** A kiosk in a session that requires staff sign-in, with nobody signed in. */
async function signInKiosk() {
  const s = await makeHelpSession({ templateIds: [tpl] });
  const k = await pairKiosk(kit, tpl, {
    entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
  });
  const row = await kit.env.DB.prepare(
    'SELECT session_id FROM scanning_devices WHERE scanner_id = ?',
  )
    .bind(s.first.id)
    .first<{ session_id: string }>();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [row?.session_id ?? '', k.id],
  );
  return k;
}

const welcome = { screen: 'welcome', greet: 'Anna' };

describe('a kiosk in a session that requires staff sign-in', () => {
  it('scans with nobody signed in', async () => {
    const k = await signInKiosk();
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const res = await kit.post(k.headers, '', codeOf(pass));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...welcome, card: { band: 'in' } });
  });

  it('confirms a lookup handle', async () => {
    const k = await signInKiosk();
    await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' }, { holderEmail: 'a@example.com' });
    const view = (await (
      await kit.post(k.headers, '/kiosk/lookup', { kind: 'email', value: 'a@example.com' })
    ).json()) as { rows?: { handle: string }[] };
    const handle = view.rows?.[0]?.handle ?? '';
    expect(handle).not.toBe('');
    const res = await kit.post(k.headers, '/kiosk/confirm', { handles: [handle] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(welcome);
  });

  it('confirms a code entry handle', async () => {
    const k = await signInKiosk();
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const view = (await (
      await kit.post(k.headers, '/kiosk/code', { code: await guestCodeOf(kit.env, pass) })
    ).json()) as { rows?: { handle: string }[] };
    const handle = view.rows?.[0]?.handle ?? '';
    expect(handle).not.toBe('');
    const res = await kit.post(k.headers, '/kiosk/confirm', { handles: [handle] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(welcome);
  });
});
