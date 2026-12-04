import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { applyOp } from '../../../shared/designer-ops/apply.ts';
import { OpSchema } from '../../../shared/designer-ops/schema.ts';
import { docOfVersion, versionBody } from '../../../shared/designer-ops/version-doc.ts';
import { first, run } from '../../platform/db.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';
import { generatedSource } from './sync.ts';

interface Created {
  id: string;
  /** The newest version: a fresh copy has no active one. */
  activeVersion: string;
}
interface Detail {
  passJson: Record<string, unknown>;
  manifest: Record<string, unknown>;
  assets: { name: string; slot: string; scale: 1 | 2 | 3; size: number; sha1: string }[];
}

let kit: BlueprintKit;
let seq = 0;

async function use(blueprint: string, name: string): Promise<Created> {
  const res = await kit.post(`/${blueprint}/use`, { orgId: kit.org.id, name });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string; versions: { version: string }[] };
  return { id: body.id, activeVersion: body.versions[0]?.version ?? '' };
}
const ops = (id: string, body: unknown, query = '', headers = kit.admin) =>
  kit.post(`/${id}/ops${query}`, body, headers);
const versionCount = async (id: string) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM template_versions WHERE template_id = ?',
      [id],
    )
  )?.n;
const detailOf = async (id: string, version: string) =>
  (await (await kit.call(`/${id}/versions/${version}`)).json()) as Detail;

const script = (name: string) => [
  { op: 'meta', name, description: 'Edited with ops.' },
  { op: 'display', part: 'subtitle', expr: 'Parity check' },
];
const STORE = 'baked:starter-store-card';

beforeAll(async () => {
  kit = await blueprintKit();
  // Rejected batches are charged now too, so the file's many requests must not drain the real budget.
  (kit.env as unknown as Record<string, unknown>).RL_TEMPLATE_UPLOAD = {
    limit: async () => ({ success: true }),
  };
});

describe('POST /templates/{id}/ops', () => {
  it('dryRun saves nothing and returns the report', async () => {
    const t = await use(STORE, 'Dry Card');
    const before = await versionCount(t.id);
    const res = await ops(
      t.id,
      { baseVersion: t.activeVersion, ops: script('Dry Card') },
      '?dryRun=true',
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      saved: boolean;
      report: { ok: boolean };
      passJson: unknown;
    };
    expect(body.saved).toBe(false);
    expect(body.report.ok).toBe(true);
    expect(body.passJson).not.toBeNull();
    expect(await versionCount(t.id)).toBe(before);
  });

  it('saves a new version without dryRun', async () => {
    const t = await use(STORE, 'Saved Card');
    const before = (await versionCount(t.id)) ?? 0;
    const res = await ops(t.id, { baseVersion: t.activeVersion, ops: script('Saved Card') });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { saved: boolean; version: string };
    expect(body.saved).toBe(true);
    expect(await versionCount(t.id)).toBe(before + 1);
  });

  it('refuses a base that is no longer the newest with 409', async () => {
    const t = await use(STORE, 'Stale Card');
    kit.clock.advance(1000);
    const saved = await ops(t.id, { baseVersion: t.activeVersion, ops: script('Stale Card') });
    expect(saved.status).toBe(200);
    await expectProblem(
      await ops(t.id, { baseVersion: t.activeVersion, ops: script('Stale Card 2') }),
      409,
      'TEMPLATE_BASE_STALE',
    );
  });

  it('refuses a baked template with 403 before any head check', async () => {
    const baked = await first<{ id: string; version: string }>(
      kit.env.DB,
      `SELECT t.id, v.version FROM templates t JOIN template_versions v ON v.template_id = t.id
       WHERE t.origin = 'baked' AND t.head_version IS NULL LIMIT 1`,
    );
    expect(baked).toBeTruthy();
    await expectProblem(
      await ops(baked?.id ?? '', { baseVersion: baked?.version, ops: script('Baked') }),
      403,
      'TEMPLATE_BAKED',
    );
  });

  it('refuses an archived template with 409 TEMPLATE_ARCHIVED, not a stale base', async () => {
    const t = await use(STORE, 'Archived Card');
    await run(
      kit.env.DB,
      "UPDATE templates SET status = 'archived', head_version = NULL WHERE id = ?",
      [t.id],
    );
    await expectProblem(
      await ops(t.id, { baseVersion: t.activeVersion, ops: script('Archived Card') }),
      409,
      'TEMPLATE_ARCHIVED',
    );
  });

  it('a rename and its revert return the first version, which is a valid base again', async () => {
    const t = await use(STORE, 'Revert Card');
    const rename = (to: string) => [{ op: 'meta', name: to, description: 'Revert test.' }];
    const save = async (base: string, to: string) => {
      kit.clock.advance(1000);
      const res = await ops(t.id, { baseVersion: base, ops: rename(to) });
      expect(res.status).toBe(200);
      return ((await res.json()) as { version: string }).version;
    };
    const v0 = await save(t.activeVersion, 'Revert Card');
    const v1 = await save(v0, 'Revert Card 2');
    expect(v1).not.toBe(v0);
    const reverted = await save(v1, 'Revert Card');
    expect(reverted).toBe(v0);
    await expectProblem(
      await ops(t.id, { baseVersion: v1, ops: script('Revert Card 3') }),
      409,
      'TEMPLATE_BASE_STALE',
    );
    expect((await ops(t.id, { baseVersion: v0, ops: script('Revert Card 3') })).status).toBe(200);
  });

  it('lets exactly one of two concurrent saves on the same base through', async () => {
    const t = await use(STORE, 'Race Card');
    const before = (await versionCount(t.id)) ?? 0;
    const results = await Promise.all(
      ['Race A', 'Race B'].map((name) =>
        ops(t.id, { baseVersion: t.activeVersion, ops: script(name) }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409) as Response;
    expect(((await loser.json()) as { code: string }).code).toBe('TEMPLATE_BASE_STALE');
    expect(await versionCount(t.id)).toBe(before + 1);
  });

  it('names the index of an invalid op and of an unknown image', async () => {
    const t = await use(STORE, 'Bad Card');
    const bad = await ops(
      t.id,
      { baseVersion: t.activeVersion, ops: [...script('Bad Card'), { op: 'nope' }] },
      '?dryRun=true',
    );
    expect(bad.status).toBe(422);
    expect(JSON.stringify(await bad.json())).toContain('ops.2');
    const image = await ops(
      t.id,
      {
        baseVersion: t.activeVersion,
        ops: [{ op: 'image', slot: 'logo', asset: { name: 'missing.png' } }],
      },
      '?dryRun=true',
    );
    expect(image.status).toBe(422);
    expect(JSON.stringify(await image.json())).toContain('ops.0.asset');
  });

  it('reuses a file in another slot under that slot’s name and saves', async () => {
    const t = await use('baked:starter-stamp-card', 'Image Card');
    const detail = await detailOf(t.id, t.activeVersion);
    const source = detail.assets.find((a) => a.name === 'icon@3x.png');
    expect(source).toBeDefined();
    const res = await ops(t.id, {
      baseVersion: t.activeVersion,
      ops: [{ op: 'image', slot: 'logo', asset: { name: 'icon@3x.png' } }],
    });
    const body = (await res.json()) as { saved: boolean; version: string };
    expect(res.status).toBe(200);
    expect(body.saved).toBe(true);
    const after = await detailOf(t.id, body.version);
    const names = after.assets.map((a) => a.name);
    expect(names.filter((n) => n === 'icon@3x.png')).toHaveLength(1);
    expect(names.filter((n) => n === 'logo@3x.png')).toHaveLength(1);
    const logo = after.assets.find((a) => a.name === 'logo@3x.png');
    expect(logo?.slot).toBe('logo');
    expect(logo?.sha1).toBe(source?.sha1);
  });

  it('reuses a file as stamp art and saves', async () => {
    const t = await use('baked:starter-stamp-card', 'Art Card');
    const detail = await detailOf(t.id, t.activeVersion);
    const filled = detail.assets.find((a) => a.name === 'stamps/filled.png');
    expect(filled).toBeDefined();
    const res = await ops(t.id, {
      baseVersion: t.activeVersion,
      ops: [{ op: 'stamps-art', slot: 'empty', asset: { name: 'stamps/filled.png' } }],
    });
    const body = (await res.json()) as { saved: boolean; version: string };
    expect(res.status).toBe(200);
    expect(body.saved).toBe(true);
    const empty = (await detailOf(t.id, body.version)).assets.find(
      (a) => a.name === 'stamps/empty.png',
    );
    expect(empty?.sha1).toBe(filled?.sha1);
  });

  it('refuses a style the plan blocks', async () => {
    const t = await use(STORE, 'Style Card');
    await run(
      kit.env.DB,
      `INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)`,
      [kit.org.id, 'templates.stylesBlocked', '["boardingPass"]', kit.clock.now()],
    );
    await expectProblem(
      await ops(t.id, {
        baseVersion: t.activeVersion,
        ops: [{ op: 'style', style: 'boardingPass' }],
      }),
      403,
      'FEATURE_NOT_INCLUDED',
    );
  });

  it('is invisible across tenants', async () => {
    const t = await use(STORE, 'Mine');
    const foreign = await kit.member(kit.other.id, ['org_admin']);
    await expectProblem(
      await ops(t.id, { baseVersion: t.activeVersion, ops: script('Mine') }, '', foreign.headers),
      404,
      'TEMPLATE_NOT_FOUND',
    );
  });

  it('needs templates:author', async () => {
    const t = await use(STORE, 'Roles');
    const reader = await kit.member(kit.org.id, ['read_only']);
    await expectProblem(
      await ops(t.id, { baseVersion: t.activeVersion, ops: script('Roles') }, '', reader.headers),
      403,
      'FORBIDDEN',
    );
  });
});

describe('POST /templates/{id}/ops authorization before staleness', () => {
  it('answers 403, not 409, to a reader on a stale base', async () => {
    const t = await use(STORE, 'Roles Stale');
    kit.clock.advance(1000);
    expect(
      (await ops(t.id, { baseVersion: t.activeVersion, ops: script('Roles Stale 2') })).status,
    ).toBe(200);
    const reader = await kit.member(kit.org.id, ['read_only']);
    await expectProblem(
      await ops(
        t.id,
        { baseVersion: t.activeVersion, ops: script('Roles Stale 3') },
        '',
        reader.headers,
      ),
      403,
      'FORBIDDEN',
    );
  });
});

describe('parity with the designer save', () => {
  const blueprints = generatedSource.templates.filter((t) => t.blueprint).map((t) => t.id);

  it('covers every blueprint', () => {
    expect(blueprints).toHaveLength(22);
  });

  it.each(blueprints)('%s: ops route equals the designer save', async (blueprint) => {
    const name = `Parity ${++seq}`;
    const viaOps = await use(blueprint, name);
    const viaDesigner = await use(blueprint, `${name} copy`);
    const input = script(name);

    const res = await ops(viaOps.id, { baseVersion: viaOps.activeVersion, ops: input });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as { saved: boolean; version: string };
    expect(saved.saved).toBe(true);

    let doc = docOfVersion(await detailOf(viaDesigner.id, viaDesigner.activeVersion));
    for (const op of input) doc = applyOp(doc, OpSchema.parse(op));
    const direct = await kit.post(
      `/${viaDesigner.id}/versions`,
      versionBody(doc, { dryRun: false }),
    );
    expect(direct.status).toBe(200);
    const web = (await direct.json()) as { saved: boolean; version: string };
    expect(web.saved).toBe(true);

    expect(saved.version).toBe(web.version);
    const [a, b] = await Promise.all([
      detailOf(viaOps.id, saved.version),
      detailOf(viaDesigner.id, web.version),
    ]);
    expect(a.passJson).toEqual(b.passJson);
    expect(a.manifest).toEqual(b.manifest);
    expect(a.assets.map((x) => `${x.name}|${x.sha1}`)).toEqual(
      b.assets.map((x) => `${x.name}|${x.sha1}`),
    );
  });
});

describe('POST /templates/{id}/ops budget', () => {
  it('charges the upload budget before validating the ops', async () => {
    const made = await use('baked:starter-stamp-card', `Budget ${++seq}`);
    const calls: string[] = [];
    const env = kit.env as unknown as Record<string, unknown>;
    const original = env.RL_TEMPLATE_UPLOAD;
    env.RL_TEMPLATE_UPLOAD = {
      limit: async ({ key }: { key: string }) => {
        calls.push(key);
        return { success: false };
      },
    };
    try {
      const res = await ops(made.id, {
        baseVersion: made.activeVersion,
        ops: [{ op: 'no-such-op' }],
      });
      expect(res.status).toBe(429);
      expect(calls.length).toBeGreaterThan(0);
    } finally {
      env.RL_TEMPLATE_UPLOAD = original;
    }
  });
});
