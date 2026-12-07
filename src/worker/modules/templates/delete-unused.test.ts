import { beforeAll, describe, expect, it } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeSession,
  makeTemplate,
  makeUser,
  persistTemplate,
} from '../../../../test/helpers/index.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { kitBuilder } from '../rehearsal/kit/template.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';
import { deleteTemplateIfUnused } from './delete-unused.ts';

let k: BlueprintKit;
beforeAll(async () => {
  k = await blueprintKit();
});
const f = () => fixtures(k.env, k.clock);
const ctx = () => createServiceContext(k.env, { clock: k.clock });

async function admin(orgId: string): Promise<SessionAuth> {
  const user = await makeUser(f());
  const invitationId = f().ids.id();
  const now = k.clock.now();
  await run(
    k.env.DB,
    `INSERT INTO org_invitations
      (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, '["org_admin"]', f().ids.token(), now, now + 3600_000, now, user.id],
  );
  await run(
    k.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [f().ids.id(), orgId, user.id, invitationId, '["org_admin"]', now],
  );
  const s = await makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
  const resolved = await createSessionStore(k.env, k.clock).resolve(s.cookieValue);
  if (!resolved) throw new Error('No session.');
  return { ...resolved, mode: 'test' } as SessionAuth;
}

async function setup() {
  const org = await makeOrg(f());
  return { org, auth: await admin(org.id) };
}

async function template(orgId: string) {
  const t = makeTemplate({ id: f().ids.id(), orgId });
  await persistTemplate(f(), t.resolved, { registry: t.registry });
  await run(k.env.DB, "UPDATE templates SET origin = 'uploaded' WHERE id = ?", [t.resolved.id]);
  return t.resolved;
}

const count = async (table: string, templateId: string) =>
  (
    await k.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE template_id = ?`)
      .bind(templateId)
      .first<{ n: number }>()
  )?.n;
const status = async (id: string) =>
  (
    await k.env.DB.prepare('SELECT status FROM templates WHERE id = ?')
      .bind(id)
      .first<{ status: string }>()
  )?.status;

describe('deleteTemplateIfUnused', () => {
  it('deletes an unused template with its versions, and again is a no-op', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    expect(await count('template_versions', t.id)).toBeGreaterThan(0);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toEqual({ deleted: true });
    expect(await status(t.id)).toBeUndefined();
    expect(await count('template_versions', t.id)).toBe(0);
    await expect(deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).rejects.toMatchObject({
      code: 'TEMPLATE_NOT_FOUND',
    });
  });

  it('marks a released template deleted, keeps its history, and is idempotent', async () => {
    const { org, auth } = await setup();
    const made = await kitBuilder.build({ ctx: ctx(), auth, orgId: org.id }, 'template');
    const releases = (await count('template_releases', made.id)) ?? 0;
    expect(releases).toBeGreaterThan(0);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, made.id)).toEqual({ deleted: true });
    expect(await status(made.id)).toBe('deleted');
    expect(await count('template_releases', made.id)).toBe(releases);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, made.id)).toEqual({ deleted: true });
  });

  it('leaves a template a pass uses', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    await makePass(f(), { orgId: org.id, template: t, mode: 'test', persist: false });
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toEqual({
      deleted: false,
      reason: 'passes',
    });
    expect(await status(t.id)).toBe('active');
  });

  const refs: [string, UnusedKind, (orgId: string, id: string) => Promise<void>][] = [
    [
      'a fork',
      'forks',
      async (orgId, id) => {
        const copy = await template(orgId);
        await run(
          k.env.DB,
          `INSERT INTO template_forks (template_id, org_id, upstream_id, created_at, updated_at)
           VALUES (?, ?, ?, 1, 1)`,
          [copy.id, orgId, id],
        );
      },
    ],
    [
      'an active scanning session',
      'scanning',
      async (orgId, id) => {
        await run(
          k.env.DB,
          `INSERT INTO scanning_sessions (id, org_id, mode, name, accepts, settings, time_zone, created_at, updated_at)
           VALUES (?, ?, 'test', 'Door', ?, '{}', 'America/Los_Angeles', 1, 1)`,
          [f().ids.id(), orgId, JSON.stringify({ templateIds: [id] })],
        );
      },
    ],
    [
      'a tag type',
      'tag_types',
      async (orgId, id) => {
        const typeId = f().ids.id();
        await run(
          k.env.DB,
          `INSERT INTO nfc_tag_types (id, org_id, name, system, use, created_at, created_by, updated_at)
           VALUES (?, ?, 'Band', 'uid', 'member', 1, 'x', 1)`,
          [typeId, orgId],
        );
        await run(k.env.DB, 'INSERT INTO nfc_tag_type_templates (type_id, template_id) VALUES (?, ?)', [
          typeId,
          id,
        ]);
      },
    ],
    [
      'a join link',
      'referenced',
      async (orgId, id) => {
        await run(
          k.env.DB,
          `INSERT INTO join_links (id, org_id, mode, template_id, token, created_at, updated_at)
           VALUES (?, ?, 'test', ?, ?, 1, 1)`,
          [f().ids.id(), orgId, id, `h1:${f().ids.token()}`],
        );
      },
    ],
    [
      'a message rule',
      'referenced',
      async (orgId, id) => {
        await run(
          k.env.DB,
          `INSERT INTO message_rules (id, org_id, mode, name, state, template_ids, anchor_kind, anchor_input, offset_amount,
             offset_unit, offset_when, time_zone, message, created_at, edited_at)
           VALUES (?, ?, 'test', 'Rule', 'on', ?, 'input', 'expiry', 1, 'day', 'before', 'America/Los_Angeles', 'Hi', 1, 1)`,
          [f().ids.id(), orgId, JSON.stringify([id])],
        );
      },
    ],
  ];
  type UnusedKind = 'forks' | 'scanning' | 'tag_types' | 'referenced';

  it.each(refs)('leaves a template that has %s', async (_name, reason, point) => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    await point(org.id, t.id);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toEqual({
      deleted: false,
      reason,
    });
    expect(await status(t.id)).toBe('active');
    expect(await count('template_versions', t.id)).toBeGreaterThan(0);
  });

  it('ignores an archived scanning session', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    await run(
      k.env.DB,
      `INSERT INTO scanning_sessions (id, org_id, mode, name, accepts, settings, time_zone, created_at, updated_at, archived_at)
       VALUES (?, ?, 'test', 'Old', ?, '{}', 'America/Los_Angeles', 1, 1, 2)`,
      [f().ids.id(), org.id, JSON.stringify({ templateIds: [t.id] })],
    );
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toEqual({ deleted: true });
  });

  it("refuses another org's template without touching it", async () => {
    const mine = await setup();
    const theirs = await setup();
    const t = await template(theirs.org.id);
    await expect(deleteTemplateIfUnused(ctx(), mine.auth, mine.org.id, t.id)).rejects.toMatchObject({
      code: 'TEMPLATE_NOT_FOUND',
    });
    expect(await status(t.id)).toBe('active');
  });

  it('refuses a template with a Live pass or release', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    await makePass(f(), { orgId: org.id, template: t, mode: 'live', persist: false });
    await expect(deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).rejects.toMatchObject({
      code: 'TEMPLATE_LIVE',
    });
    expect(await status(t.id)).toBe('active');
  });
});
