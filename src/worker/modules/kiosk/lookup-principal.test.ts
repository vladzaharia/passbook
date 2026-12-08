import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { run } from '../../platform/db.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

const seen: Pick<ScanActor, 'staff'>[] = [];
vi.mock('./lookup.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lookup.ts')>();
  return {
    ...real,
    kioskLookup: (...args: Parameters<typeof real.kioskLookup>) => {
      seen.push({ staff: args[1].staff });
      return real.kioskLookup(...args);
    },
  };
});

let kit: ScanKit;

beforeEach(async () => {
  seen.length = 0;
  kit = await setupScanKit();
});

describe('kiosk principal (K-D4)', () => {
  it('runs lookup as the device while a manager is signed in', async () => {
    const templateId = await kit.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const k = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const boss = await kit.staff('manager');
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ? WHERE id = ?',
      [boss.id, now, now, k.id],
    );
    const res = await kit.post(k.headers, '/kiosk/lookup', { kind: 'email', value: 'a@b.co' });
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.staff).toBeNull();
  });
});

describe('kiosk routes with an admin-setup actor', () => {
  it('refuses Find me, code and confirm, and the lookup never runs', async () => {
    const templateId = await kit.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const k = await pairKiosk(kit, templateId);
    const scope = { orgId: kit.org.id, timeZone: 'UTC', setupId: k.id };
    const bodies: [string, unknown][] = [
      ['/kiosk/lookup', { kind: 'email', value: 'a@b.co' }],
      ['/kiosk/code', { code: 'ZZZZZZ' }],
      ['/kiosk/confirm', { lookupId: 'x', passId: 'x' }],
    ];
    for (const [path, body] of bodies) {
      const res = await kit.post(kit.admin(), path, { ...(body as object), scope });
      await expectProblem(res, 403, ['KIOSK_ONLY', 'SCAN_ADMIN_SETUP_REQUIRED']);
    }
    expect(seen).toHaveLength(0);
  });
});

describe('kiosk own acts with staff sign-in on', () => {
  const bind = async (kioskId: string) => {
    const boss = await kit.staff('manager');
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ? WHERE id = ?',
      [boss.id, now, now, kioskId],
    );
  };

  async function guestFlow(manager: boolean) {
    const templateId = await kit.scanTemplate('Guest card', {
      actions: [CHECK_IN],
      access: ACCESS,
      roles: { guestCode: 'memberNo' },
    });
    const pass = await kit.scanPass(
      templateId,
      { plan: 'guest', firstName: 'Anna' },
      { holderEmail: 'anna@example.com' },
    );
    const code = await guestCodeOf(kit.env, pass);
    const k = await pairKiosk(
      kit,
      templateId,
      { entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true } },
      { settings: { staffSignIn: true } },
    );
    if (manager) await bind(k.id);
    const rows = async (res: Response) => {
      expect(res.status).toBe(200);
      const body = (await res.json()) as { screen: string; rows: { firstName: string }[] };
      return [body.screen, body.rows.map((r) => r.firstName)];
    };
    const byEmail = await kit.post(k.headers, '/kiosk/lookup', {
      kind: 'email',
      value: 'anna@example.com',
    });
    const byCode = await kit.post(k.headers, '/kiosk/code', { code });
    const handle = (
      (await (
        await kit.post(k.headers, '/kiosk/lookup', { kind: 'email', value: 'anna@example.com' })
      ).json()) as { rows: { handle: string }[] }
    ).rows[0]?.handle;
    const confirm = await kit.post(k.headers, '/kiosk/confirm', { handles: [handle] });
    return [await rows(byEmail), await rows(byCode), (await confirm.json()) as { screen: string }];
  }

  it('finds, takes a code and confirms with nobody signed in, as with a manager', async () => {
    const alone = await guestFlow(false);
    expect(alone[0]).toEqual(['choose', ['Anna']]);
    expect(alone[1]).toEqual(['choose', ['Anna']]);
    expect(alone[2]).toMatchObject({ screen: 'welcome' });
    kit = await setupScanKit();
    const withBoss = await guestFlow(true);
    expect(withBoss).toEqual(alone);
  });
});
