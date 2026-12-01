import { beforeAll, describe, expect, it } from 'vitest';
import { crc32 } from '../../../passkit/index.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { googleCompiler } from '../../../passkit/wallets/google/compilers.ts';
import { resolveWalletView } from '../../../passkit/wallets/view.ts';
import { first, run } from '../../platform/db.ts';
import { type Harness, harness } from '../../workflows/identity-provision-test-fixtures.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { createIdentityResolver } from '../identities/resolver.ts';
import { startProvision } from '../identities/run-start.ts';
import { setBrand } from '../templates/brand.ts';
import { buildKey, sha1Hex } from '../templates/package/hash.ts';
import { createTemplateRegistry } from '../templates/registry.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { brandedOrg } from './brand-layer.ts';
import { buildArtifact } from './builder.ts';
import { createPassRow } from './create.ts';
import { overrideDeps } from './deps.ts';
import { ICON_PNG } from './pass-test-fixtures.ts';
import { getOrg } from './repo-read-issuance.ts';
import { getPass } from './repo-read-pass.ts';

let h: Harness;
let orgIdentityId = '';
let brandId = '';
let templateId = '';
let seq = 0;

const system = { type: 'system', id: 'system' } as const;

async function ownTemplate(): Promise<string> {
  const { kit } = h;
  const id = `brand-pass-${seq++}`;
  const manifest = structuredClone(kit.template.manifest) as TemplateManifest;
  const pass = structuredClone(kit.template.passJson) as PassJson;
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
  h = await harness('brand-pass');
  overrideDeps(h.env, { registry: createTemplateRegistry(h.env, { ctx: h.kit.ctx }) });
  const db = h.env.DB;
  await startProvision(h.kit.ctx, { orgId: h.org.id, createdBy: null }).then(({ runId }) =>
    h.start(runId),
  );
  const row = await first<{ id: string }>(
    db,
    'SELECT id FROM signing_identities WHERE org_id = ?',
    [h.org.id],
  );
  orgIdentityId = row?.id ?? '';
  await run(db, 'UPDATE orgs SET default_identity_id = ? WHERE id = ?', [orgIdentityId, h.org.id]);
  brandId = 'brand-pass-kids';
  await run(
    db,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, 'Kids Club', '{}', 'active', 1, 1, 1)`,
    [brandId, h.org.id],
  );
  templateId = await ownTemplate();
  const first1 = await approveAppleRelease(h.kit, {
    orgId: h.org.id,
    templateId,
    version: '1.0.0',
  });
  await setBrand(h.kit.ctx, first1.authorAuth, templateId, brandId);
  await approveAppleRelease(h.kit, { orgId: h.org.id, templateId, version: '1.0.0' });
}, 120_000);

async function issue(): Promise<NonNullable<Awaited<ReturnType<typeof getPass>>>> {
  const { requireApprovedRelease } = await import('../templates/releases.ts');
  const release = await requireApprovedRelease(h.kit.ctx, templateId, h.org.id, 'live', 'apple');
  const made = await createPassRow(jobCtxOf(h.kit), {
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
  return made;
}

/** The pass as a rebuild renders it: the brand layered over the org, as the publish flow does. */
async function rebuilt(pass: {
  id: string;
  brandId: string | null;
  identityId: string;
  serial: string;
  authToken: string;
  webServiceUrl: string;
}): Promise<PassJson> {
  const org = await getOrg(h.env.DB, h.org.id);
  if (!org) throw new Error('missing org');
  const issuer = await brandedOrg(h.env.DB, org, pass.brandId);
  const artifact = await buildArtifact(h.kit.ctx, {
    orgId: h.org.id,
    orgName: issuer.name,
    personal: issuer.personal,
    branding: issuer.branding,
    passId: pass.id,
    serial: pass.serial,
    authToken: pass.authToken,
    webServiceUrl: pass.webServiceUrl,
    identityId: pass.identityId,
    templateId,
    personalization: { memberName: 'Alex Morgan' },
    status: 'active',
  });
  return artifact.passJson;
}

describe('pass brand', () => {
  it('signs with the org ID while the brand provisions, then the brand ID; old passes keep theirs', async () => {
    const early = await issue();
    expect(early.brandId).toBe(brandId);
    expect(early.identityId).toBe(orgIdentityId);
    const json = await rebuilt(early);
    expect(json.organizationName).toBe('Kids Club');

    const brandIdentity = 'brand-pass-identity';
    await run(
      h.env.DB,
      `INSERT INTO signing_identities
         (id, org_id, label, pass_type_identifier, team_identifier, source, is_default, created_at, provenance,
          rotation, cert_pem, brand_id, not_after, credential_id, issuing)
       SELECT ?, org_id, 'Kids', 'pass.test.kids', team_identifier, source, 0, created_at, provenance,
          rotation, cert_pem, ?, not_after, credential_id, 1
       FROM signing_identities WHERE id = ?`,
      [brandIdentity, brandId, orgIdentityId],
    );
    const resolver = createIdentityResolver(h.env);
    const now = h.kit.clock.now();
    expect((await resolver.forOrg(h.org.id, null, now, { brandId })).id).toBe(brandIdentity);
    expect((await resolver.forOrg(h.org.id, null, now)).id).toBe(orgIdentityId);
    await run(h.env.DB, 'DELETE FROM signing_identities WHERE id = ?', [brandIdentity]);
    const old = await getPass(h.env.DB, early.id);
    expect(old?.identityId).toBe(orgIdentityId);
    expect(old?.brandId).toBe(brandId);
  });

  it('the pass brand never changes', async () => {
    const pass = await issue();
    await expect(
      run(h.env.DB, 'UPDATE passes SET brand_id = NULL WHERE id = ?', [pass.id]),
    ).rejects.toThrow(/PASS_BRAND_IMMUTABLE/);
  });

  it('feeds the brand name to the wallet view (Google issuerName, Samsung providerName read view.org)', async () => {
    const pass = await issue();
    const json = await rebuilt(pass);
    const view = resolveWalletView(
      { passJson: json, assets: [], report: { ok: true, issues: [] } } as never,
      h.kit.template.manifest,
      {
        now: new Date(h.kit.clock.now()),
        timeZone: 'America/Los_Angeles',
        locales: ['en'],
        input: { memberName: 'Alex Morgan' },
      },
    );
    expect(view.org).toBe('Kids Club');
    const opts = { now: new Date(h.kit.clock.now()), omit: [] };
    expect(JSON.stringify(await googleCompiler.compile(view, opts))).toContain('Kids Club');
  });

  it('carries the brand logo and icon into the pass package, read from under the brand', async () => {
    const pass = await issue();
    const hashOf = async (): Promise<string> => {
      const org = await getOrg(h.env.DB, h.org.id);
      if (!org) throw new Error('missing org');
      const issuer = await brandedOrg(h.env.DB, org, pass.brandId);
      return (
        await buildArtifact(h.kit.ctx, {
          orgId: h.org.id,
          orgName: issuer.name,
          personal: issuer.personal,
          branding: issuer.branding,
          passId: pass.id,
          serial: pass.serial,
          authToken: pass.authToken,
          webServiceUrl: pass.webServiceUrl,
          identityId: pass.identityId,
          templateId,
          personalization: { memberName: 'Alex Morgan' },
          status: 'active',
        })
      ).contentHash;
    };
    const before = await hashOf();
    const v = 'v1abc';
    const sha = await sha1Hex(ICON_PNG);
    for (const slot of ['logo', 'icon'] as const)
      for (const scale of [2, 3]) {
        await h.env.BUCKET.put(
          `orgs/${h.org.id}/brands/${brandId}/branding/versions/${v}/${slot}@${scale}x.png`,
          ICON_PNG,
        );
      }
    const image = { sha: sha.padEnd(64, '0'), w: 114, h: 114, storageVersion: v };
    await run(h.env.DB, 'UPDATE brands SET branding = ? WHERE id = ?', [
      JSON.stringify({ logo: image, icon: image }),
      brandId,
    ]);
    expect(await hashOf()).not.toBe(before);
  });
});
