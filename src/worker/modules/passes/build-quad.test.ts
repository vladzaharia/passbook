import { beforeAll, describe, expect, it } from 'vitest';
import { crc32 } from '../../../passkit/index.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { quadText } from '../../../shared/quad-code.ts';
import { all, first, run } from '../../platform/db.ts';
import { type Harness, harness } from '../../workflows/identity-provision-test-fixtures.ts';
import { beginTransfer } from '../apple/credential-transfer-test-fixtures.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { startProvision } from '../identities/run-start.ts';
import { passQuadText } from '../quad-codes/pass-text.ts';
import { revealedCode } from '../scan/scan-code-test-fixtures.ts';
import { buildKey, sha1Hex } from '../templates/package/hash.ts';
import { createTemplateRegistry } from '../templates/registry.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { buildArtifact } from './builder.ts';
import { reissuePage } from './bulk-reissue-page.ts';
import { createPassRow } from './create.ts';
import { overrideDeps } from './deps.ts';
import { ICON_PNG } from './pass-test-fixtures.ts';
import type { Pass } from './repo.ts';
import { getOrg } from './repo-read-issuance.ts';
import { getPass } from './repo-read-pass.ts';
import { QUAD_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { updatePass } from './service.ts';

const TEXT = /^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/;
const system = { type: 'system', id: 'system' } as const;

let h: Harness;
let templateId = '';

interface Variant {
  id: string;
  quad: boolean;
  alt?: string;
}

async function quadTemplate({ id, quad, alt }: Variant): Promise<string> {
  const { kit } = h;
  const manifest = structuredClone(kit.template.manifest) as TemplateManifest;
  manifest.bindings = [
    ...manifest.bindings,
    ...(quad
      ? [{ to: { field: 'quad-code' }, value: '{{pass.quadCode}}', omitIfEmpty: true } as const]
      : []),
    ...(alt
      ? [
          { to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' } as const,
          { to: { barcode: 0, prop: 'altText' }, value: alt } as const,
        ]
      : []),
  ];
  const pass = structuredClone(kit.template.passJson) as PassJson;
  if (quad) pass.generic?.primaryFields?.push({ key: 'quad-code', label: 'QuadCode', value: '' });
  if (alt)
    pass.barcodes = [{ format: 'PKBarcodeFormatQR', message: 'x', messageEncoding: 'iso-8859-1' }];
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
  templateId = await quadTemplate({ id: 'build-quad-tpl', quad: true });
  await approveAppleRelease(h.kit, { orgId: h.org.id, templateId, version: '1.0.0' });
}, 120_000);

async function variant(v: Variant): Promise<string> {
  const id = await quadTemplate(v);
  await approveAppleRelease(h.kit, { orgId: h.org.id, templateId: id, version: '1.0.0' });
  return id;
}

async function issue(tpl = templateId, memberName = 'Alex Morgan') {
  const release = await requireApprovedRelease(h.kit.ctx, tpl, h.org.id, 'live', 'apple');
  return createPassRow(jobCtxOf(h.kit), {
    orgId: h.org.id,
    templateId: tpl,
    templateVersion: release.version,
    input: { memberName },
    holderEmail: null,
    source: 'manual',
    mode: 'live',
    actor: system,
    execution: { kind: 'system' },
  });
}

async function emit(
  pass: Awaited<ReturnType<typeof issue>>,
  tpl = templateId,
  name = 'Alex Morgan',
) {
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
    templateId: tpl,
    personalization: { memberName: name },
    status: 'active',
    mode: 'live',
    scanCode: await keyOf(pass),
  });
}

const keyOf = (pass: { id: string }) => revealedCode(h.kit, pass.id, h.org.id);

const fieldValue = (json: PassJson) =>
  json.generic?.primaryFields?.find((f) => f.key === 'quad-code')?.value;

describe('pass.quadCode', () => {
  it('emits quadText(Q) into the bound field', async () => {
    const pass = await issue();
    const q = await passQuadText(h.kit.ctx, { id: pass.id, orgId: h.org.id }, await keyOf(pass));
    expect(q).toMatch(TEXT);
    const artifact = await emit(pass);
    expect(fieldValue(artifact.passJson)).toBe(q);
    expect(fieldValue(artifact.passJson)).toBe(quadText((q ?? '').replace(' ', '')));
  });

  it('never stores Q: no text column of any table holds it, through issue, publish, reissue and transfer', async () => {
    const pass = await issue();
    await emit(pass);
    const q =
      (await passQuadText(h.kit.ctx, { id: pass.id, orgId: h.org.id }, await keyOf(pass))) ?? '';
    expect(q).toMatch(TEXT);
    const admin = { type: 'user', id: 'admin-1' } as const;
    await updatePass(
      jobCtxOf(h.kit),
      admin,
      pass.id,
      { input: { memberName: 'Alex Morgan II' } },
      { scope: h.org.id },
    );
    await reissuePage(
      jobCtxOf(h.kit),
      { templateId, version: null, orgId: h.org.id, mode: 'live', cause: 'branding' },
      null,
    );
    const transfer = await beginTransfer(h.kit, (await getPass(h.env.DB, pass.id)) as Pass);
    expect(['pending', 'completed']).toContain(transfer.state);
    const plain = q.replace(' ', '');
    const needles = [q, quadText(plain), plain, encodeURIComponent(quadText(plain))].map((n) =>
      n.toLowerCase(),
    );
    const tables = await all<{ name: string }>(
      h.env.DB,
      `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'`,
    );
    let scanned = 0;
    for (const { name } of tables) {
      const cols = await all<{ name: string }>(
        h.env.DB,
        `SELECT name FROM pragma_table_info('${name}') WHERE type LIKE '%TEXT%' OR type = ''`,
      );
      if (!cols.length) continue;
      const rows = await all<Record<string, unknown>>(
        h.env.DB,
        `SELECT ${cols.map((c) => `"${c.name}"`).join(', ')} FROM "${name}"`,
      );
      for (const row of rows) {
        for (const [col, value] of Object.entries(row)) {
          scanned++;
          const text = String(value ?? '').toLowerCase();
          for (const needle of needles) expect(text, `${name}.${col}`).not.toContain(needle);
        }
      }
    }
    expect(scanned).toBeGreaterThan(100);
  });

  it('refuses the quad sentinel in any input, whatever the template', async () => {
    const plain = await variant({ id: 'build-quad-plain', quad: false });
    const pass = await issue(plain);
    await expect(emit(pass, plain, QUAD_CODE_SENTINEL)).rejects.toMatchObject({
      code: 'SCAN_CODE_RESERVED',
    });
  });

  it('replaces the full scan code in barcode alt text with the typed code', async () => {
    const tpl = await variant({
      id: 'build-quad-alt',
      quad: false,
      alt: 'Code: {{pass.scanCode}}',
    });
    const pass = await issue(tpl);
    const q =
      (await passQuadText(h.kit.ctx, { id: pass.id, orgId: h.org.id }, await keyOf(pass))) ?? '';
    expect(q).toMatch(TEXT);
    const artifact = await emit(pass, tpl);
    const barcode = artifact.passJson.barcodes?.[0];
    expect(barcode?.altText).toBe(`Code: ${q}`);
    expect(barcode?.altText).not.toContain(await keyOf(pass));
    expect(barcode?.message).toBe(await keyOf(pass));
  });
});
