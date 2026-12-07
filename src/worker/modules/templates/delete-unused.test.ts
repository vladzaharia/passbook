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
import { authorizeTemplateMutation, storageOrg } from './mutations.ts';
import { r2Prefix } from './registry.ts';
import { getTemplate } from './repo.ts';
import { deleteUploadedTemplate, softDeleteUploadedTemplate } from './repo-mutations.ts';
import { noLiveUse, noReferences } from './repo-unused.ts';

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

const audited = async (id: string) =>
  (
    await k.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'template.delete' AND target_id = ?",
    )
      .bind(id)
      .first<{ n: number }>()
  )?.n;

const policy = (orgId: string, id: string) =>
  run(
    k.env.DB,
    `INSERT INTO template_channel_policies (org_id, mode, template_id, channels, updated_by, updated_at)
     VALUES (?, 'test', ?, '{}', 'x', 1)`,
    [orgId, id],
  );

async function joinLink(orgId: string, id: string) {
  await run(
    k.env.DB,
    `INSERT INTO join_links (id, org_id, mode, template_id, token, created_at, updated_at)
     VALUES (?, ?, 'test', ?, ?, 1, 1)`,
    [f().ids.id(), orgId, id, `h1:${f().ids.token()}`],
  );
}

/** A Live release at the template's head, as a legacy release pins the active version. */
async function liveRelease(orgId: string, id: string) {
  const hex = (n: number) => n.toString(16).padStart(64, '0');
  await run(k.env.DB, 'UPDATE templates SET active_version = head_version WHERE id = ?', [id]);
  await run(
    k.env.DB,
    `INSERT INTO template_releases (id, template_id, org_id, mode, provider, generation, version, candidate_hash,
       content_hash, adapter_revision, adapter_capabilities, audience_policy_revision, source, action, created_at)
     SELECT ?, id, ?, 'live', 'apple', 1, active_version, ?, ?, 1, '["apple-passkit"]', 1, 'legacy', 'legacy', 1
     FROM templates WHERE id = ?`,
    [f().ids.id(), orgId, hex(1), hex(2), id],
  );
}

describe('deleteTemplateIfUnused', () => {
  it('hard-deletes a never-released template with its versions and policies', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    expect(await count('template_versions', t.id)).toBeGreaterThan(0);
    await policy(org.id, t.id);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toEqual({
      deleted: true,
      removal: 'hard',
    });
    expect(await status(t.id)).toBeUndefined();
    expect(await count('template_versions', t.id)).toBe(0);
    expect(await count('template_channel_policies', t.id)).toBe(0);
    expect(await audited(t.id)).toBe(1);
    await expect(deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).rejects.toMatchObject({
      code: 'TEMPLATE_NOT_FOUND',
    });
  });

  it('removes nothing when a join link appears after the check (hard path, in the batch)', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    const row = await getTemplate(k.env.DB, t.id);
    if (!row) throw new Error('No row.');
    const authority = await authorizeTemplateMutation(ctx(), auth, row, 'templates:publish');
    await joinLink(org.id, t.id);
    expect(
      await deleteUploadedTemplate(ctx(), row, t.id, authority, [noReferences(org.id, t.id)]),
    ).toBe(false);
    expect(await status(t.id)).toBe('active');
    expect(await count('template_versions', t.id)).toBeGreaterThan(0);
  });

  it('removes nothing when a pass appears after the check (hard path, in the batch)', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    const row = await getTemplate(k.env.DB, t.id);
    if (!row) throw new Error('No row.');
    const authority = await authorizeTemplateMutation(ctx(), auth, row, 'templates:publish');
    await makePass(f(), { orgId: org.id, template: t, mode: 'test', persist: false });
    expect(
      await deleteUploadedTemplate(ctx(), row, t.id, authority, [noReferences(org.id, t.id)]),
    ).toBe(false);
    expect(await status(t.id)).toBe('active');
  });

  it('marks nothing deleted when a reference, pass or Live release appears after the check (soft path)', async () => {
    const { org, auth } = await setup();
    const made = await kitBuilder.build({ ctx: ctx(), auth, orgId: org.id }, 'template');
    const row = await getTemplate(k.env.DB, made.id);
    if (!row) throw new Error('No row.');
    const authority = await authorizeTemplateMutation(ctx(), auth, row, 'templates:publish');
    const soft = (checks: Parameters<typeof softDeleteUploadedTemplate>[5]) =>
      softDeleteUploadedTemplate(ctx(), row, made.id, authority, k.clock.now(), checks);
    await joinLink(org.id, made.id);
    expect(await soft([noReferences(org.id, made.id)])).toBe(false);
    await run(k.env.DB, 'DELETE FROM join_links WHERE template_id = ?', [made.id]);
    await liveRelease(org.id, made.id);
    expect(await soft([noLiveUse(made.id)])).toBe(false);
    expect(await status(made.id)).toBe('active');
  });

  it('throws TEMPLATE_LIVE for a Live release (checked before the batch)', async () => {
    const { org, auth } = await setup();
    const made = await kitBuilder.build({ ctx: ctx(), auth, orgId: org.id }, 'template');
    await liveRelease(org.id, made.id);
    await expect(deleteTemplateIfUnused(ctx(), auth, org.id, made.id)).rejects.toMatchObject({
      code: 'TEMPLATE_LIVE',
    });
    expect(await status(made.id)).toBe('active');
  });

  it('refuses a hard delete while another org holds a join link to it', async () => {
    const { org, auth } = await setup();
    const other = await makeOrg(f());
    const t = await template(org.id);
    await joinLink(other.id, t.id);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toEqual({
      deleted: false,
      reason: 'referenced',
    });
    expect(await status(t.id)).toBe('active');
  });

  it('reports revoked authority with its own reason', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    const revoking = {
      ...k.env,
      DB: new Proxy(k.env.DB, {
        get(target, prop) {
          if (prop === 'batch')
            return async (...a: Parameters<D1Database['batch']>) => {
              await run(k.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE org_id = ?', [
                k.clock.now(),
                org.id,
              ]);
              return target.batch(...a);
            };
          const v = Reflect.get(target, prop);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    } as typeof k.env;
    expect(
      await deleteTemplateIfUnused(
        createServiceContext(revoking, { clock: k.clock }),
        auth,
        org.id,
        t.id,
      ),
    ).toEqual({ deleted: false, reason: 'authority_revoked' });
    expect(await status(t.id)).toBe('active');
  });

  it('still removes the R2 assets when the audit write fails', async () => {
    const { org, auth } = await setup();
    const t = await template(org.id);
    const row = await getTemplate(k.env.DB, t.id);
    if (!row) throw new Error('No row.');
    const key = `${r2Prefix(await storageOrg(ctx(), row), t.id)}asset.bin`;
    await k.env.BUCKET.put(key, 'x');
    const failing = {
      ...k.env,
      DB: new Proxy(k.env.DB, {
        get(target, prop) {
          if (prop === 'prepare')
            return (sql: string) => {
              if (sql.includes('audit_log')) throw new Error('audit down'); // sql-shape
              return target.prepare(sql);
            };
          const v = Reflect.get(target, prop);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    } as typeof k.env;
    expect(
      await deleteTemplateIfUnused(
        createServiceContext(failing, { clock: k.clock }),
        auth,
        org.id,
        t.id,
      ),
    ).toEqual({ deleted: true, removal: 'hard' });
    expect(await k.env.BUCKET.get(key)).toBeNull();
    expect(await audited(t.id)).toBe(0);
  });

  it('marks a released template deleted, keeps its history, and is idempotent', async () => {
    const { org, auth } = await setup();
    const made = await kitBuilder.build({ ctx: ctx(), auth, orgId: org.id }, 'template');
    const releases = (await count('template_releases', made.id)) ?? 0;
    expect(releases).toBeGreaterThan(0);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, made.id)).toEqual({
      deleted: true,
      removal: 'soft',
    });
    expect(await status(made.id)).toBe('deleted');
    expect(await count('template_releases', made.id)).toBe(releases);
    expect(await audited(made.id)).toBe(1);
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, made.id)).toEqual({
      deleted: true,
      removal: 'soft',
    });
    expect(await audited(made.id)).toBe(1);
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
        await run(
          k.env.DB,
          'INSERT INTO nfc_tag_type_templates (type_id, template_id) VALUES (?, ?)',
          [typeId, id],
        );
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
    expect(await deleteTemplateIfUnused(ctx(), auth, org.id, t.id)).toMatchObject({
      deleted: true,
    });
  });

  it("refuses another org's template without touching it", async () => {
    const mine = await setup();
    const theirs = await setup();
    const t = await template(theirs.org.id);
    await expect(deleteTemplateIfUnused(ctx(), mine.auth, mine.org.id, t.id)).rejects.toMatchObject(
      {
        code: 'TEMPLATE_NOT_FOUND',
      },
    );
    // Own auth with the other org's id: the template is still not found.
    await expect(
      deleteTemplateIfUnused(ctx(), mine.auth, theirs.org.id, t.id),
    ).rejects.toBeDefined();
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
