import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import { CreatedScanningDeviceSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { first, run } from '../../platform/db.ts';
import { resetGuardCache } from './guard-cache.ts';
import { type Headers, staffSessionFixture } from './staff-session-test-fixtures.ts';
import { ORIGIN } from './test-kit.ts';

let seq = 0;
const fixture = staffSessionFixture();
beforeAll(fixture.setup);
beforeEach(resetGuardCache);

/** A device whose own snapshot says staff sign-in is on while its parent's is off, warmed in the guard cache. */
async function warmDevice() {
  const { kit, fake, call, deskTemplate } = fixture;
  const event = await kit.event({ templateIds: [deskTemplate] });
  const admin = fake.admin();
  const created = await call('POST', '/scanning-sessions', admin, {
    orgId: kit.org.id,
    name: `Parent staff switch ${seq}`,
    timeZone: 'UTC',
    accepts: { eventId: event.id },
    settings: { staffSignIn: false, roleWithoutSignIn: 'door' },
  });
  expect(created.status).toBe(201);
  const parent = (await created.json()) as { id: string };
  const added = await call('POST', `/scanning-sessions/${parent.id}/devices`, admin, {
    name: `Warm scanner ${++seq}`,
    surface: 'phone',
  });
  expect(added.status).toBe(201);
  const device = CreatedScanningDeviceSchema.parse(await added.json());
  const paired = await call(
    'POST',
    '/scan/pair',
    { origin: ORIGIN },
    { code: device.pairing?.code ?? '' },
  );
  expect(paired.status).toBe(200);
  const cookie = paired.headers.get('set-cookie')?.split(';')[0] ?? '';
  const { csrfToken } = ScanSessionSchema.parse(await paired.json());
  const headers: Headers = { cookie, origin: ORIGIN, 'x-csrf-token': csrfToken ?? '' };
  await run(
    kit.env.DB,
    "UPDATE scanners SET settings = json_set(settings, '$.staffSignIn', json('true')) WHERE id = ?",
    [device.id],
  );
  const warm = await call('POST', '/scan/lookup', headers, { q: 'a' });
  expect(warm.status).toBe(200);
  return { admin, parent, headers };
}

async function scanRows() {
  const row = await first<{ n: number }>(fixture.kit.env.DB, 'SELECT COUNT(*) AS n FROM scans');
  return row?.n ?? 0;
}

describe('guard cache entry recorded under a parent that does not require staff', () => {
  async function switchParentOn(admin: Headers, parentId: string) {
    const response = await fixture.call('PATCH', `/scanning-sessions/${parentId}`, admin, {
      settings: { staffSignIn: true },
    });
    expect(response.status).toBe(200);
  }

  it('answers STAFF_REQUIRED on the grant path when the parent switches staff sign-in on', async () => {
    const { admin, parent, headers } = await warmDevice();
    // Warm the entry through the grant path itself, so the claim carries the cached epochs.
    const pass = await fixture.kit.scanPass(fixture.deskTemplate);
    expect((await fixture.action(headers, pass)).status).toBe(200);
    const before = await scanRows();
    await switchParentOn(admin, parent.id);
    const denied = await fixture.action(headers, await fixture.kit.scanPass(fixture.deskTemplate));
    await fixture.problem(denied, 403, 'STAFF_REQUIRED');
    expect(await scanRows()).toBe(before);
  });

  it('answers STAFF_REQUIRED on lookup when the parent switches staff sign-in on', async () => {
    const { admin, parent, headers } = await warmDevice();
    const before = await scanRows();
    await switchParentOn(admin, parent.id);
    const denied = await fixture.call('POST', '/scan/lookup', headers, { q: 'a' });
    await fixture.problem(denied, 403, 'STAFF_REQUIRED');
    expect(await scanRows()).toBe(before);
  });
});
