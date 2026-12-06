import { beforeAll, describe, expect, it } from 'vitest';
import { crc32 } from '../../../passkit/index.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { quadText } from '../../../shared/quad-code.ts';
import { all, first, run } from '../../platform/db.ts';
import { type Harness, harness } from '../../workflows/identity-provision-test-fixtures.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { startProvision } from '../identities/run-start.ts';
import { passQuadText } from '../quad-codes/pass-text.ts';
import { buildKey, sha1Hex } from '../templates/package/hash.ts';
import { createTemplateRegistry } from '../templates/registry.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { buildArtifact } from './builder.ts';
import { createPassRow } from './create.ts';
import { overrideDeps } from './deps.ts';
import { ICON_PNG } from './pass-test-fixtures.ts';
import { getOrg } from './repo-read-issuance.ts';

const TEXT = /^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/;
const system = { type: 'system', id: 'system' } as const;

let h: Harness;
let templateId = '';

async function quadTemplate(): Promise<string> {
  const { kit } = h;
  const id = 'build-quad-tpl';
  const manifest = structuredClone(kit.template.manifest) as TemplateManifest;
  manifest.bindings = [
    ...manifest.bindings,
    { to: { field: 'quad-code' }, value: '{{pass.quadCode}}', omitIfEmpty: true },
  ];
  const pass = structuredClone(kit.template.passJson) as PassJson;
  pass.generic?.primaryFields?.push({ key: 'quad-code', label: 'QuadCode', value: '' });
  const key = `templates/${h.org.id}/${id}/1.0.0/icon.png`;
  await kit.env.BUCKET.put(key, ICON_PNG);
  const entry = {
    name: 'icon.png',
    slot: 'icon',
    scale: 1,
    size: ICON_PNG.length,
    sha1: await sha1Hex(ICON_PNG),
    crc32: crc32(ICON_PNG),
    width: 38,
    height: 38,
    source: { kind: 'r2', key },
  };
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `INSERT INTO templates (id, org_id, slug, name, origin, active_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'uploaded', '1.0.0', ?, ?)`,
    [id, h.org.id, id, manifest.name, now, now],
  );
  await run(
    kit.env.DB,
    `INSERT INTO template_versions (template_id, version, manifest, pass_json, assets, build_key, created_at)
     VALUES (?, '1.0.0', ?, ?, ?, ?, ?)`,
    [
      id,
      JSON.stringify(manifest),
      JSON.stringify(pass),
      JSON.stringify([entry]),
      await buildKey({ manifest, passJson: pass, assets: [entry] }),
      now,
    ],
  );
  return id;
}

beforeAll(async () => {
  h = await harness('build-quad');
  overrideDeps(h.env, { registry: createTemplateRegistry(h.env, { ctx: h.kit.ctx }) });
  const { runId } = await startProvision(h.kit.ctx, { orgId: h.org.id, createdBy: null });
  await h.start(runId);
  const row = await first<{ id: string }>(
    h.env.DB,
    'SELECT id FROM signing_identities WHERE org_id = ?',
    [h.org.id],
  );
  await run(h.env.DB, 'UPDATE orgs SET default_identity_id = ? WHERE id = ?', [
    row?.id ?? '',
    h.org.id,
  ]);
  templateId = await quadTemplate();
  await approveAppleRelease(h.kit, { orgId: h.org.id, templateId, version: '1.0.0' });
}, 120_000);

async function issue() {
  const release = await requireApprovedRelease(h.kit.ctx, templateId, h.org.id, 'live', 'apple');
  return createPassRow(jobCtxOf(h.kit), {
    orgId: h.org.id,
    templateId,
    templateVersion: release.version,
    input: { memberName: 'Alex Morgan' },
    holderEmail: null,
    source: 'manual',
    mode: 'live',
    actor: system,
    execution: { kind: 'system' },
  });
}

async function emit(pass: Awaited<ReturnType<typeof issue>>) {
  const org = await getOrg(h.env.DB, h.org.id);
  if (!org) throw new Error('missing org');
  return buildArtifact(h.kit.ctx, {
    orgId: h.org.id,
    orgName: org.name,
    personal: false,
    passId: pass.id,
    serial: pass.serial,
    authToken: pass.authToken,
    webServiceUrl: pass.webServiceUrl,
    identityId: pass.identityId,
    templateId,
    personalization: { memberName: 'Alex Morgan' },
    status: 'active',
    mode: 'live',
    scanCode: pass.scanCode,
  });
}

const fieldValue = (json: PassJson) =>
  json.generic?.primaryFields?.find((f) => f.key === 'quad-code')?.value;

describe('pass.quadCode', () => {
  it('emits quadText(Q) into the bound field', async () => {
    const pass = await issue();
    const q = await passQuadText(h.kit.ctx, { id: pass.id, orgId: h.org.id }, pass.scanCode);
    expect(q).toMatch(TEXT);
    const artifact = await emit(pass);
    expect(fieldValue(artifact.passJson)).toBe(q);
    expect(fieldValue(artifact.passJson)).toBe(quadText((q ?? '').replace(' ', '')));
  });

  it('never stores Q: no text column of passes or pass_versions holds it', async () => {
    const pass = await issue();
    await emit(pass);
    const q =
      (await passQuadText(h.kit.ctx, { id: pass.id, orgId: h.org.id }, pass.scanCode)) ?? '';
    expect(q).toMatch(TEXT);
    const needles = [q, q.replace(' ', '')].map((s) => s.toLowerCase());
    for (const [table, key] of [
      ['passes', 'id'],
      ['pass_versions', 'pass_id'],
    ] as const) {
      const cols = await all<{ name: string }>(
        h.env.DB,
        `SELECT name FROM pragma_table_info('${table}') WHERE type LIKE '%TEXT%' OR type = ''`,
      );
      const rows = await all<Record<string, unknown>>(
        h.env.DB,
        `SELECT ${cols.map((c) => c.name).join(', ')} FROM ${table} WHERE ${key} = ?`,
        [pass.id],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        for (const [col, value] of Object.entries(row)) {
          const text = String(value ?? '').toLowerCase();
          for (const needle of needles) expect(text, `${table}.${col}`).not.toContain(needle);
        }
      }
    }
  });
});
