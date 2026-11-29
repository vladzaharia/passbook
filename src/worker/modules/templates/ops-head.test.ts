import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejectsCode } from '../../../../test/helpers/denial.ts';
import { type Fixtures, fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { basicPackage, zipOf } from './package/fixtures.ts';
import { type CommitArgs, commitVersion } from './persist.ts';
import { getTemplate } from './repo.ts';
import { headVersionOf } from './repo-persist.ts';
import { fakeAssets, importZip, type TemplateAuthorFixture, templateAuthor } from './testing.ts';

let env: AppEnv;
let clock: ManualClock;
let f: Fixtures;
let ctx: ServiceContext;
let orgId: string;
let author: TemplateAuthorFixture;
let seq = 0;

interface Made {
  templateId: string;
  base: CommitArgs;
  v0: string;
}

async function made(name: string): Promise<Made> {
  const imported = await importZip(env, clock, {
    orgId,
    name,
    zip: zipOf(basicPackage()),
    createdBy: author.userId,
    authority: author.authority,
  });
  if (!imported.result) throw new Error('Import failed');
  const { templateId, version } = imported.result;
  const row = await first<{ manifest: string; pass_json: string; assets: string; report: string }>(
    env.DB,
    'SELECT manifest, pass_json, assets, report FROM template_versions WHERE template_id = ? AND version = ?',
    [templateId, version],
  );
  const template = await getTemplate(env.DB, templateId);
  if (!row || !template) throw new Error('Expected the imported version');
  return {
    templateId,
    v0: version,
    base: {
      plan: { templateId, isNew: false, existing: template },
      orgId,
      slug: template.slug,
      name: template.name,
      description: template.description,
      createdBy: author.userId,
      guardActive: true,
      authorities: [author.authority],
      body: {
        version,
        manifest: JSON.parse(row.manifest),
        passJson: JSON.parse(row.pass_json),
        assets: JSON.parse(row.assets),
        report: JSON.parse(row.report),
        styles: template.styles,
      },
    },
  };
}

/** The commit of `m`'s content (the import's own) or of a variant named `variant`. */
function commitOf(m: Made, variant: string | null, freshAfter?: string): CommitArgs {
  const body = variant
    ? {
        ...m.base.body,
        version: `${m.v0}-${variant}`,
        manifest: { ...m.base.body.manifest, description: variant },
      }
    : m.base.body;
  return { ...m.base, body, ...(freshAfter ? { freshAfter } : {}) };
}
const versionOf = (m: Made, variant: string | null) => (variant ? `${m.v0}-${variant}` : m.v0);
const head = (m: Made) => headVersionOf(env.DB, m.templateId);
const versionCount = async (m: Made) =>
  (
    await first<{ n: number }>(
      env.DB,
      'SELECT COUNT(*) AS n FROM template_versions WHERE template_id = ?',
      [m.templateId],
    )
  )?.n;

beforeAll(async () => {
  clock = new ManualClock();
  env = await makeEnv({ ASSETS: fakeAssets() });
  f = fixtures(env, clock);
  ctx = createServiceContext(env, { clock });
  orgId = (await makeOrg(f)).id;
  author = await templateAuthor(env, clock, orgId);
}, 30_000);

describe('templates.head_version', () => {
  it('a new template starts at its first version', async () => {
    const m = await made(`Head New ${++seq}`);
    expect(await head(m)).toBe(m.v0);
  });

  it('a deduplicated save moves the head back to the existing version', async () => {
    const m = await made(`Head Dedup ${++seq}`);
    clock.advance(1000);
    await commitVersion(ctx, commitOf(m, 'a'));
    expect(await head(m)).toBe(versionOf(m, 'a'));
    clock.advance(1000);
    const again = await commitVersion(ctx, commitOf(m, null));
    expect(again.versionCreated).toBe(false);
    expect(await head(m)).toBe(m.v0);
  });

  it('an edit and its revert leave the returned version usable as a base', async () => {
    const m = await made(`Head Revert ${++seq}`);
    clock.advance(1000);
    await commitVersion(ctx, commitOf(m, 'a', m.v0));
    clock.advance(1000);
    const back = await commitVersion(ctx, commitOf(m, null, versionOf(m, 'a')));
    expect(back.versionCreated).toBe(false);
    expect(await head(m)).toBe(m.v0);
    clock.advance(1000);
    await commitVersion(ctx, commitOf(m, 'b', m.v0));
    expect(await head(m)).toBe(versionOf(m, 'b'));
  });

  it('after a rollback the restored version is the base and the rolled-back one is stale', async () => {
    const m = await made(`Head Rollback ${++seq}`);
    clock.advance(1000);
    await commitVersion(ctx, commitOf(m, 'a', m.v0));
    // What a release rollback does (repo-release-write.ts): the head returns to the restored version.
    await run(env.DB, 'UPDATE templates SET head_version = ? WHERE id = ?', [m.v0, m.templateId]);
    clock.advance(1000);
    await expect(commitVersion(ctx, commitOf(m, 'b', versionOf(m, 'a')))).rejects.toMatchObject({
      code: 'TEMPLATE_BASE_STALE',
      headVersion: m.v0,
    });
    await commitVersion(ctx, commitOf(m, 'b', m.v0));
    expect(await head(m)).toBe(versionOf(m, 'b'));
  });

  it('refuses a base the head left after the early checks, through the batch guard', async () => {
    const m = await made(`Head Guard ${++seq}`);
    const before = await versionCount(m);
    // The head moves without a new row, so only the batch's own head = base guard can notice.
    await run(env.DB, 'UPDATE templates SET head_version = ? WHERE id = ?', [
      'moved',
      m.templateId,
    ]);
    await expectRejectsCode(commitVersion(ctx, commitOf(m, 'a', m.v0)), 'TEMPLATE_BASE_STALE');
    expect(await versionCount(m)).toBe(before);
    expect(await head(m)).toBe('moved');
  });

  it('a commit refused for different content leaves the head where it was', async () => {
    const m = await made(`Head Conflict ${++seq}`);
    clock.advance(1000);
    await commitVersion(ctx, commitOf(m, 'a', m.v0));
    const other = commitOf(m, 'a', versionOf(m, 'a'));
    other.body = { ...other.body, manifest: { ...other.body.manifest, description: 'changed' } };
    await expectRejectsCode(commitVersion(ctx, other), 'TEMPLATE_VERSION_CONFLICT');
    expect(await head(m)).toBe(versionOf(m, 'a'));
    // A refused commit on another head still cannot move it.
    await run(env.DB, 'UPDATE templates SET head_version = ? WHERE id = ?', [m.v0, m.templateId]);
    await expectRejectsCode(
      commitVersion(ctx, { ...other, freshAfter: m.v0 }),
      'TEMPLATE_VERSION_CONFLICT',
    );
    expect(await head(m)).toBe(m.v0);
  });

  it('lets exactly one of two commits on the same base win', async () => {
    const m = await made(`Head Race ${++seq}`);
    const before = (await versionCount(m)) ?? 0;
    const results = await Promise.allSettled([
      commitVersion(ctx, commitOf(m, 'a', m.v0)),
      commitVersion(ctx, commitOf(m, 'b', m.v0)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: 'TEMPLATE_BASE_STALE' });
    expect(await versionCount(m)).toBe(before + 1);
    const winner = results[0]?.status === 'fulfilled' ? 'a' : 'b';
    expect(await head(m)).toBe(versionOf(m, winner));
  });

  it('answers 403 before 409 when the grant is gone and the base is stale', async () => {
    const m = await made(`Head Grant ${++seq}`);
    await run(env.DB, 'UPDATE templates SET head_version = ? WHERE id = ?', [
      'moved',
      m.templateId,
    ]);
    // A membership cannot be restored, so the revoked author is a different one.
    const revoked = await templateAuthor(env, clock, orgId);
    await run(env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [
      clock.now(),
      revoked.membershipId,
    ]);
    await expect(
      commitVersion(ctx, { ...commitOf(m, 'a', m.v0), authorities: [revoked.authority] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await head(m)).toBe('moved');
  });
});

describe('migration 0311 backfill', () => {
  const [text = ''] = Object.values(
    import.meta.glob('../../../../migrations/0311_templates_head_version.sql', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  );
  const UPDATE = text.slice(text.indexOf('UPDATE templates'));

  it('takes the active version, else the newest by created_at then version', async () => {
    const active = await made(`Backfill Active ${++seq}`);
    clock.advance(1000);
    await commitVersion(ctx, commitOf(active, 'a'));
    await run(env.DB, 'UPDATE templates SET active_version = ? WHERE id = ?', [
      active.v0,
      active.templateId,
    ]);
    const newest = await made(`Backfill Newest ${++seq}`);
    // Two versions with the same created_at: the greater version wins.
    clock.advance(1000);
    await commitVersion(ctx, commitOf(newest, 'a'));
    await commitVersion(ctx, commitOf(newest, 'b'));
    const tied = [versionOf(newest, 'a'), versionOf(newest, 'b')].sort().at(-1);
    await run(
      env.DB,
      'UPDATE templates SET head_version = NULL, active_version = NULL WHERE id IN (?, ?)',
      [active.templateId, newest.templateId],
    );
    await run(env.DB, 'UPDATE templates SET active_version = ? WHERE id = ?', [
      active.v0,
      active.templateId,
    ]);
    await run(env.DB, UPDATE);
    expect(await head(active)).toBe(active.v0);
    expect(await head(newest)).toBe(tied);
    const rows = await all<{ n: number }>(
      env.DB,
      "SELECT COUNT(*) AS n FROM templates WHERE head_version IS NULL AND origin = 'uploaded'",
    );
    expect(rows[0]?.n).toBe(0);
  });
});
