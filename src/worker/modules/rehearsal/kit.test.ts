import { describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { archiveScanningSession } from '../scan/scanning-session-archive.ts';
import { captureConsoleSessionCountAuthority } from '../scan/scanning-session-dto.ts';
import { updateScanningSession } from '../scan/scanning-sessions.ts';
import { sessionAuthority } from '../scan/target-authority.ts';
import { kitHarness } from './kit-test-fixtures.ts';
import { defaultRegistry } from './registry.ts';
import { keepPractice } from './service.ts';
import { discardPractice } from './service-discard.ts';

// rehearsal-sample is held back in production; these tests run it, and only the quickstart marker stays on.
vi.mock('../../../shared/blocked-markers.ts', async (orig) => ({
  ...(await orig<typeof import('../../../shared/blocked-markers.ts')>()),
  blockedNow: (until?: string) => until === 'marker:workbench-lesson-host',
}));

const LESSON = 'rehearsal-sample';
const FULL = [
  'template',
  'pass:alex',
  'pass:maya',
  'pass:leo',
  'session:front-desk',
  'staff:sam',
  'device:scan-as-admin',
];
const SHARED = ['staff:sam', 'device:scan-as-admin'];

const h = kitHarness(LESSON, FULL);
const { orgs, person, ctx, kit, count } = h;

describe('practice kit pieces', () => {
  it('two concurrent builds make one template and both return it', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const [a, b] = await Promise.all([
      kit(auth, org.id, ['template']),
      kit(auth, org.id, ['template']),
    ]);
    expect(a.pieces.template?.id).toBeTruthy();
    expect(b.pieces).toEqual(a.pieces);
    expect(await count('rehearsal_practice', org.id)).toBe(1);
  });

  it('gives two learners in one org their own template, and a repeat after Discard', async () => {
    const { org } = await orgs();
    const a = await person(org.id, 'org_admin');
    const b = await person(org.id, 'org_admin');
    const [first, second] = await Promise.all([
      kit(a, org.id, ['template']),
      kit(b, org.id, ['template']),
    ]);
    expect(first.pieces.template?.id).not.toBe(second.pieces.template?.id);
    await discardPractice(ctx(), a, org.id, LESSON, defaultRegistry);
    const again = await kit(a, org.id, ['template']);
    expect(again.pieces.template?.id).toBeTruthy();
    expect(again.pieces.template?.id).not.toBe(first.pieces.template?.id);
    const names = await h.k.env.DB.prepare(
      "SELECT name FROM templates WHERE org_id = ? AND name LIKE 'Corner Coffee card%'",
    )
      .bind(org.id)
      .all();
    expect(names.results).toEqual([]);
  });

  it('builds again after Keep leaves the kit active with no practice row', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const first = await kit(auth, org.id, ['template']);
    await keepPractice(ctx(), auth, org.id, LESSON);
    const again = await kit(auth, org.id, ['template']);
    expect(again.pieces.template?.id).toBeTruthy();
    expect(again.pieces.template?.id).not.toBe(first.pieces.template?.id);
    expect(await count('rehearsal_practice', org.id)).toBe(1);
  });

  it('builds again after a failed build left an active template and no row', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const first = await kit(auth, org.id, ['template']);
    await run(h.k.env.DB, 'DELETE FROM rehearsal_practice WHERE org_id = ?', [org.id]);
    const again = await kit(auth, org.id, ['template']);
    expect(again.pieces.template?.id).not.toBe(first.pieces.template?.id);
    const status = await h.k.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(first.pieces.template?.id)
      .first<{ status: string }>();
    expect(status?.status).toBe('active');
  });

  it('keeps building kits past six repeats', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const ids = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const made = await kit(auth, org.id, ['template']);
      ids.add(made.pieces.template?.id ?? '');
      await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry);
    }
    expect(ids.size).toBe(8);
  });

  it('builds a full kit, builds nothing twice, and discards it in reverse', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const first = await kit(auth, org.id);
    expect(Object.keys(first.pieces)).toEqual(FULL);
    expect(first.pieces.template?.kind).toBe('template');
    expect(first.pieces['pass:alex']?.kind).toBe('pass');
    expect(first.pieces['session:front-desk']?.kind).toBe('scanning-session');
    expect(first.pieces['staff:sam']?.kind).toBe('scan-staff');
    const again = await kit(auth, org.id);
    expect(again.pieces).toEqual(first.pieces);
    expect(await count('passes', org.id)).toBe(3);
    expect(
      await count(
        'scanning_sessions',
        org.id,
        `AND id = '${first.pieces['session:front-desk']?.id}'`,
      ),
    ).toBe(1);

    const out = await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry);
    expect(out.failed).toEqual([]);
    expect(out.discarded).toBe(FULL.length - SHARED.length);
    expect(await count('passes', org.id, 'AND deleted_at IS NULL')).toBe(0);
    const session = await h.k.env.DB.prepare(
      'SELECT archived_at AS a FROM scanning_sessions WHERE id = ?',
    )
      .bind(first.pieces['session:front-desk']?.id)
      .first<{ a: number | null }>();
    expect(session?.a).not.toBeNull();
    const template = await h.k.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(first.pieces.template?.id)
      .first<{ status: string }>();
    expect(template?.status).toBe('archived');
    // Shared pieces stay: Sam is not disabled and the Console's own device is not revoked.
    const sam = await h.k.env.DB.prepare('SELECT disabled_at AS d FROM scan_staff WHERE id = ?')
      .bind(first.pieces['staff:sam']?.id)
      .first<{ d: number | null }>();
    expect(sam?.d).toBeNull();
    // Discarding again changes nothing.
    expect((await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry)).discarded).toBe(0);
  });

  it('deletes an unused kit template on discard, keeping its releases', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const made = await kit(auth, org.id, ['template']);
    const id = made.pieces.template?.id;
    expect(id).toBeTruthy();
    const out = await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry);
    expect(out).toEqual({ discarded: 1, failed: [] });
    const template = await h.k.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(id)
      .first<{ status: string }>();
    expect(template?.status).toBe('deleted');
  });

  it('skips an archived session on discard', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const made = await kit(auth, org.id, ['template', 'session:front-desk']);
    const id = made.pieces['session:front-desk']?.id ?? '';
    const authority = await sessionAuthority(ctx(), auth, org.id, 'scanning:manage');
    const read = await sessionAuthority(ctx(), auth, org.id, 'scanning:read');
    const count = () => captureConsoleSessionCountAuthority(ctx(), auth, read);
    await updateScanningSession(
      ctx(),
      auth.userId,
      id,
      { status: 'ended' },
      authority,
      await count(),
    );
    await archiveScanningSession(ctx(), auth.userId, id, authority, await count());
    const out = await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry);
    expect(out.failed).toEqual([]);
    expect(out.discarded).toBe(2);
  });

  it('refuses a caller who lacks the capability, so a kit never grants more', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'read_only');
    for (const piece of [
      'template',
      'pass:alex',
      'session:front-desk',
      'staff:sam',
      'device:scan-as-admin',
    ])
      await expect(kit(auth, org.id, [piece])).rejects.toMatchObject({ status: 403 });
    expect(await count('templates', org.id)).toBe(0);
    expect(await count('passes', org.id)).toBe(0);
    expect(await count('scanning_sessions', org.id)).toBe(0);
  });

  it('refuses Live', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin', 'live');
    await expect(kit(auth, org.id)).rejects.toMatchObject({ code: 'PRACTICE_TEST_ONLY' });
    for (const piece of FULL) {
      const builder = await defaultRegistry.kit[piece.split(':')[0] as string]?.();
      await expect(
        builder?.kitBuilder.build({ ctx: ctx(), auth, orgId: org.id }, piece),
      ).rejects.toMatchObject({ code: 'PRACTICE_NOT_FOUND' });
    }
  });

  it("refuses another org's ids", async () => {
    const { org, other } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const mine = await kit(auth, org.id, ['template', 'session:front-desk']);
    const theirs = await person(other.id, 'org_admin');
    await expect(kit(theirs, org.id, ['template'])).rejects.toMatchObject({ status: 403 });
    const kind = await defaultRegistry.kinds['scanning-session']?.();
    await expect(
      kind?.practiceKind.verify(
        { ctx: ctx(), auth: theirs, orgId: other.id },
        mine.pieces['session:front-desk']?.id ?? '',
      ),
    ).rejects.toMatchObject({ code: 'PRACTICE_NOT_FOUND' });
    const tkind = await defaultRegistry.kinds.template?.();
    await expect(
      tkind?.practiceKind.verify(
        { ctx: ctx(), auth: theirs, orgId: other.id },
        mine.pieces.template?.id ?? '',
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('shares Sam and the device between learners without a registry row', async () => {
    const { org } = await orgs();
    const a = await person(org.id, 'org_admin');
    const b = await person(org.id, 'org_admin');
    const first = await kit(a, org.id, SHARED);
    const second = await kit(b, org.id, SHARED);
    expect(second.pieces['staff:sam']).toEqual(first.pieces['staff:sam']);
    expect(second.pieces['device:scan-as-admin']?.id).not.toBe(
      first.pieces['device:scan-as-admin']?.id,
    );
    expect(await count('rehearsal_practice', org.id)).toBe(0);
    expect((await discardPractice(ctx(), b, org.id, LESSON, defaultRegistry)).discarded).toBe(0);
    expect((await kit(a, org.id, ['staff:sam'])).pieces['staff:sam']).toEqual(
      first.pieces['staff:sam'],
    );
  });

  it('leaves one entity when one learner builds a piece twice at once', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    await kit(auth, org.id, ['template']);
    const [x, y] = await Promise.all([
      kit(auth, org.id, ['pass:alex']),
      kit(auth, org.id, ['pass:alex']),
    ]);
    expect(x.pieces['pass:alex']).toEqual(y.pieces['pass:alex']);
    expect(await count('passes', org.id, 'AND deleted_at IS NULL')).toBe(1);
    expect(await count('rehearsal_practice', org.id, "AND entity_kind = 'pass'")).toBe(1);
  });

  it("builds the session and device in the org's own time zone", async () => {
    const { org } = await orgs();
    await run(
      h.k.env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', '\"America/New_York\"', ?)",
      [`org:${org.id}`, h.k.clock.now()],
    );
    const auth = await person(org.id, 'org_admin');
    const made = await kit(auth, org.id, [
      'template',
      'session:front-desk',
      'device:scan-as-admin',
    ]);
    const session = await h.k.env.DB.prepare(
      'SELECT time_zone AS z FROM scanning_sessions WHERE id = ?',
    )
      .bind(made.pieces['session:front-desk']?.id)
      .first<{ z: string }>();
    const device = await h.k.env.DB.prepare('SELECT time_zone AS z FROM scanners WHERE id = ?')
      .bind(made.pieces['device:scan-as-admin']?.id)
      .first<{ z: string }>();
    expect(session?.z).toBe('America/New_York');
    expect(device?.z).toBe('America/New_York');
  });

  it('refuses to mark or discard staff in Live use', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const id = 'staff-live-1';
    const now = h.k.clock.now();
    await run(
      h.k.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_by, created_at, updated_at)
       VALUES (?, ?, 'Lee', 'door', 'x', ?, ?, ?, ?)`,
      [id, org.id, now, auth.userId, now, now],
    );
    await run(
      h.k.env.DB,
      `INSERT INTO scanners (id, org_id, mode, kind, name, settings, time_zone, staff_id, created_at, updated_at)
       VALUES ('scanner-live-1', ?, 'live', 'device', 'Door', '{}', 'America/Los_Angeles', ?, ?, ?)`,
      [org.id, id, now, now],
    );
    const kind = await defaultRegistry.kinds['scan-staff']?.();
    const scope = { ctx: ctx(), auth, orgId: org.id };
    await expect(kind?.practiceKind.verify(scope, id)).rejects.toMatchObject({
      code: 'PRACTICE_LIVE',
    });
    await expect(kind?.practiceKind.discard(scope, id)).rejects.toMatchObject({
      code: 'PRACTICE_LIVE',
    });
  });

  it('refuses staff in Live use on a personal device', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const now = h.k.clock.now();
    await run(
      h.k.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_by, created_at, updated_at)
       VALUES ('staff-live-2', ?, 'Kim', 'door', 'x', ?, ?, ?, ?)`,
      [org.id, now, auth.userId, now, now],
    );
    await run(
      h.k.env.DB,
      `INSERT INTO scanners (id, org_id, mode, kind, name, settings, time_zone, ownership, personal_staff_id, created_at, updated_at)
       VALUES ('scanner-live-2', ?, 'live', 'device', 'Kim phone', '{}', 'America/Los_Angeles', 'personal', 'staff-live-2', ?, ?)`,
      [org.id, now, now],
    );
    const kind = await defaultRegistry.kinds['scan-staff']?.();
    await expect(
      kind?.practiceKind.verify({ ctx: ctx(), auth, orgId: org.id }, 'staff-live-2'),
    ).rejects.toMatchObject({ code: 'PRACTICE_LIVE' });
  });

  it('needs the template before the pieces that use it', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    await expect(kit(auth, org.id, ['pass:alex'])).rejects.toMatchObject({
      code: 'PRACTICE_NOT_FOUND',
    });
  });
});
