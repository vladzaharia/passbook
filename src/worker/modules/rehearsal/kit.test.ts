import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { OrgRole } from '../../../shared/contracts/org-membership.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { archiveScanningSession } from '../scan/scanning-session-archive.ts';
import { captureConsoleSessionCountAuthority } from '../scan/scanning-session-dto.ts';
import { updateScanningSession } from '../scan/scanning-sessions.ts';
import { sessionAuthority } from '../scan/target-authority.ts';
import { type BlueprintKit, blueprintKit } from '../templates/blueprint-test-fixtures.ts';
import { defaultRegistry } from './registry.ts';
import { discardPractice, makeKit } from './service.ts';

const LESSON = 'rehearsal-sample';
const FULL = [
  'template',
  'pass:alex',
  'pass:maya',
  'pass:leo',
  'session:front-desk',
  'staff:sam',
  'staff:dana',
  'device:scan-as-admin',
];

let k: BlueprintKit;
beforeAll(async () => {
  k = await blueprintKit();
});

/** A fresh pair of orgs per test: the kit env is built once. */
async function orgs() {
  const f = fixtures(k.env, k.clock);
  return { org: await makeOrg(f), other: await makeOrg(f) };
}

async function person(orgId: string, role: OrgRole, mode: 'test' | 'live' = 'test') {
  const f = fixtures(k.env, k.clock);
  const user = await makeUser(f);
  const invitationId = f.ids.id();
  const now = k.clock.now();
  await run(
    k.env.DB,
    `INSERT INTO org_invitations
      (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, JSON.stringify([role]), f.ids.token(), now, now + 3600_000, now, user.id],
  );
  await run(
    k.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [f.ids.id(), orgId, user.id, invitationId, JSON.stringify([role]), now],
  );
  const s = await makeSession(f, { userId: user.id, roles: ['user', 'console'] });
  const resolved = await createSessionStore(k.env, k.clock).resolve(s.cookieValue);
  if (!resolved) throw new Error('No session.');
  return { ...resolved, mode } as SessionAuth;
}

const ctx = () => createServiceContext(k.env, { clock: k.clock });
const kit = (auth: SessionAuth, orgId: string, pieces: string[] = FULL) =>
  makeKit(ctx(), auth, orgId, LESSON, pieces, defaultRegistry);
const count = async (table: string, orgId: string, extra = '') =>
  (
    await k.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ? ${extra}`)
      .bind(orgId)
      .first<{ n: number }>()
  )?.n;

describe('practice kit pieces', () => {
  it('builds a full kit, builds nothing twice, and discards it in reverse', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const first = await kit(auth, org.id);
    expect(Object.keys(first.pieces)).toEqual(FULL);
    expect(first.pieces.template?.kind).toBe('template');
    expect(first.pieces['pass:alex']?.kind).toBe('pass');
    expect(first.pieces['session:front-desk']?.kind).toBe('scanning-session');
    expect(first.pieces['staff:dana']?.kind).toBe('scan-staff');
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
    expect(out.discarded).toBe(FULL.length);
    expect(await count('passes', org.id, 'AND deleted_at IS NULL')).toBe(0);
    const session = await k.env.DB.prepare(
      'SELECT archived_at AS a FROM scanning_sessions WHERE id = ?',
    )
      .bind(first.pieces['session:front-desk']?.id)
      .first<{ a: number | null }>();
    expect(session?.a).not.toBeNull();
    const template = await k.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(first.pieces.template?.id)
      .first<{ status: string }>();
    expect(template?.status).toBe('archived');
    const dana = await k.env.DB.prepare('SELECT disabled_at AS d FROM scan_staff WHERE id = ?')
      .bind(first.pieces['staff:dana']?.id)
      .first<{ d: number | null }>();
    expect(dana?.d).not.toBeNull();
    // Discarding again changes nothing.
    expect((await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry)).discarded).toBe(0);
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
      'staff:dana',
      'device:scan-as-admin',
    ])
      await expect(kit(auth, org.id, [piece])).rejects.toMatchObject({
        status: expect.any(Number),
      });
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

  it('needs the template before the pieces that use it', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    await expect(kit(auth, org.id, ['pass:alex'])).rejects.toMatchObject({
      code: 'PRACTICE_NOT_FOUND',
    });
  });
});
