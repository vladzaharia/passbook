import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { kitHarness } from './kit-test-fixtures.ts';
import { defaultRegistry } from './registry.ts';
import { discardPractice } from './service.ts';

const LESSON = 'open-a-door';
const DOOR = ['template:door', 'pass:door-alex', 'pass:door-maya', 'pass:door-leo', 'session:door'];

const h = kitHarness(LESSON, DOOR);
const { orgs, person, ctx, kit, count } = h;

describe('door kit pieces', () => {
  it('builds a door kit once, with a check-in action, and discards it', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    const first = await kit(auth, org.id);
    expect(Object.keys(first.pieces)).toEqual(DOOR);
    expect(first.pieces['template:door']?.kind).toBe('template');
    expect(first.pieces['session:door']?.kind).toBe('scanning-session');
    expect((await kit(auth, org.id)).pieces).toEqual(first.pieces);
    expect(await count('passes', org.id)).toBe(3);
    expect(await count('templates', org.id)).toBe(1);
    const tpl = await h.k.env.DB.prepare('SELECT name, status FROM templates WHERE id = ?')
      .bind(first.pieces['template:door']?.id)
      .first<{ name: string; status: string }>();
    expect(tpl?.name).toBe('Front door day pass');
    const pass = await h.k.env.DB.prepare('SELECT holder_email AS e FROM passes WHERE id = ?')
      .bind(first.pieces['pass:door-alex']?.id)
      .first<{ e: string }>();
    expect(pass?.e).toBe('alex@example.com');

    const out = await discardPractice(ctx(), auth, org.id, LESSON, defaultRegistry);
    expect(out.failed).toEqual([]);
    expect(out.discarded).toBe(DOOR.length);
    expect(await count('passes', org.id, 'AND deleted_at IS NULL')).toBe(0);
    const archived = await h.k.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(first.pieces['template:door']?.id)
      .first<{ status: string }>();
    expect(archived?.status).toBe('archived');
  });

  it('gives a second learner their own door kit', async () => {
    const { org, other } = await orgs();
    const a = await kit(await person(org.id, 'org_admin'), org.id);
    const b = await kit(await person(other.id, 'org_admin'), other.id);
    expect(b.pieces['pass:door-alex']?.id).not.toBe(a.pieces['pass:door-alex']?.id);
    expect(b.pieces['template:door']?.id).not.toBe(a.pieces['template:door']?.id);
  });

  it('refuses a caller who lacks the capability', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'read_only');
    for (const piece of ['template:door', 'pass:door-alex', 'session:door'])
      await expect(kit(auth, org.id, [piece])).rejects.toMatchObject({ status: 403 });
    expect(await count('templates', org.id)).toBe(0);
    expect(await count('passes', org.id)).toBe(0);
    expect(await count('scanning_sessions', org.id)).toBe(0);
  });

  it('refuses Live', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin', 'live');
    await expect(kit(auth, org.id)).rejects.toMatchObject({ code: 'PRACTICE_TEST_ONLY' });
    for (const piece of DOOR) {
      const builder = await defaultRegistry.kit[piece.split(':')[0] as string]?.();
      await expect(
        builder?.kitBuilder.build({ ctx: ctx(), auth, orgId: org.id }, piece),
      ).rejects.toMatchObject({ code: 'PRACTICE_NOT_FOUND' });
    }
  });

  it("builds the door session in the org's own time zone", async () => {
    const { org } = await orgs();
    await run(
      h.k.env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', '\"America/New_York\"', ?)",
      [`org:${org.id}`, h.k.clock.now()],
    );
    const auth = await person(org.id, 'org_admin');
    const made = await kit(auth, org.id, ['template:door', 'session:door']);
    const session = await h.k.env.DB.prepare(
      'SELECT name, time_zone AS z FROM scanning_sessions WHERE id = ?',
    )
      .bind(made.pieces['session:door']?.id)
      .first<{ name: string; z: string }>();
    expect(session).toEqual({ name: 'Front door', z: 'America/New_York' });
  });

  it('needs the door template before the pieces that use it', async () => {
    const { org } = await orgs();
    const auth = await person(org.id, 'org_admin');
    await expect(kit(auth, org.id, ['pass:door-alex'])).rejects.toMatchObject({
      code: 'PRACTICE_NOT_FOUND',
    });
  });
});
