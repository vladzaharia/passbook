import { makeSession, makeTemplate, persistTemplate } from '../../../../test/helpers/index.ts';
import type {
  CredentialOfflineScope,
  RecordSnapshot,
  RecordTrustProposal,
} from '../../../shared/contracts/credential-offline.ts';
import type { ReservedRecord } from '../../../shared/contracts/record-custody.ts';
import { type RecordSubject, subjectsDigest } from '../../../shared/credential-offline-subjects.ts';
import { recordSignedInput, TAG_TECH } from '../../../shared/tag-record-sign.ts';
import { run } from '../../platform/db.ts';
import { resolveSession } from '../auth/sessions.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { createPassRow } from '../passes/create.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import type { keysetFixture } from './keysets-test-fixtures.ts';
import type { RecordRequest } from './record-issuer.ts';
import { tagRef } from './tag-ref.ts';

export async function issuerAdmin(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  org: string,
  userId: string,
) {
  const { ctx, env, clock, fx } = f.kit;
  const token = await makeSession(fx, {
    userId,
    roles: ['user'],
    amr: 'oidc',
    authTime: clock.now(),
  });
  const session = await resolveSession(env, clock, token.cookieValue);
  if (!session) throw new Error('Missing issuer session.');
  const admin = await tenantAuthorityOf(ctx, { ...session, mode: 'test' }, org, 'org:manage');
  if (admin.kind !== 'session') throw new Error('A personal administrator is required.');
  return admin;
}

export async function readyIssue<
  I extends {
    admin: { user: { id: string } };
    scope: CredentialOfflineScope;
    privateKeys: Map<number, CryptoKey>;
    proposal: RecordTrustProposal;
    approve(path: string, payload: unknown): Promise<unknown>;
  },
>(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  i: I,
  signed: (
    issuer: I,
    rosterRequired: boolean,
    digest: string,
    resource: string,
  ) => Promise<RecordSnapshot>,
  daily = false,
  mixed = false,
) {
  const data = await readyStock(f, i, daily, mixed);
  await i.approve('/trust', i.proposal);
  await i.approve(
    '',
    await signed(i, true, await subjectsDigest(i.scope, data.req.subjects), data.pass.templateId),
  );
  const key = i.privateKeys.get(0);
  if (!key) throw new Error('Missing fixture key.');
  const custody = {
    ready: async () => true,
    sign: async ({ scope, uid, body }: ReservedRecord) => {
      const tech = scope.profile === 'basic' ? TAG_TECH.type2 : TAG_TECH.ntag424;
      const bytes = recordSignedInput({ orgId: scope.orgId, mode: scope.mode, uid, tech }, body);
      return new Uint8Array(
        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new Uint8Array(bytes)),
      );
    },
  };
  return { ...data, custody };
}

export async function recordPass(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  org: string,
  daily: boolean,
) {
  const { ctx, fx } = f.kit;
  await approveAppleRelease(f.kit, { orgId: org, mode: 'test' });
  type FixturePass = {
    id: string;
    templateId: string;
    ownerGeneration: number;
    credentialGeneration: number;
  };
  let pass: FixturePass;
  if (daily) {
    const { resolved, registry } = makeTemplate({ id: ctx.ids.id(), orgId: org });
    const icon = await new Response(await registry.openAsset(resolved, 'icon.png')).arrayBuffer();
    const template = f.kit.registry.add({
      id: resolved.id,
      orgId: org,
      version: resolved.version,
      passJson: resolved.passJson,
      manifest: {
        ...resolved.manifest,
        scan: {
          actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in', repeat: 'daily' }],
        },
      },
      assets: { 'icon.png': new Uint8Array(icon) },
    });
    await persistTemplate(fx, template, { registry: f.kit.registry });
    const release = await approveAppleRelease(f.kit, {
      orgId: org,
      mode: 'test',
      templateId: template.id,
      version: template.version,
    });
    pass = await createPassRow(jobCtxOf({ ctx }), {
      orgId: org,
      templateId: template.id,
      templateVersion: release.version,
      releaseId: release.id,
      releaseGeneration: release.generation,
      input: { memberName: 'Alex Morgan' },
      holderEmail: null,
      source: 'manual',
      mode: 'test',
      execution: { kind: 'system' },
      actor: { type: 'system', id: null },
    });
  } else {
    pass = await f.kit.pass({ orgId: org, mode: 'test' });
  }
  return pass;
}

export async function readyStock(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  i: { admin: { user: { id: string } }; scope: CredentialOfflineScope },
  daily = false,
  mixed = false,
) {
  const { ctx, env, clock } = f.kit;
  const org = i.scope.orgId;
  const now = clock.now();
  const admin = await issuerAdmin(f, org, i.admin.user.id);
  const pass = await recordPass(f, org, daily);
  const uid = '04aabbccddeeff';
  const { ref, hint } = await tagRef(env, org, 'test', uid);
  const tag = ctx.ids.id();
  const carrier = ctx.ids.id();
  const subject: RecordSubject = {
    bindingId: ctx.ids.id(),
    assignmentId: ctx.ids.id(),
    credentialId: ctx.ids.id(),
    ownerGeneration: pass.ownerGeneration,
    credentialGeneration: pass.credentialGeneration,
    assignmentGeneration: 1,
    units: [{ catalog: 42, product: 1, unit: 1, startHours: 0, durationHours: 1 }],
  };
  if (mixed)
    subject.units.push({ catalog: 42, product: 2, unit: 2, startHours: 0, durationHours: 1 });
  await run(
    env.DB,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at)
    VALUES (?,?,'test',?,'uid',?,?)`,
    [tag, org, ref, hint, now],
  );
  await run(
    env.DB,
    `INSERT INTO carriers(id,org_id,mode,lot_id,inventory_ref,profile,custody_state,created_at)
    VALUES (?,?,'test',?,?,'basic','commissioned',?)`,
    [carrier, org, ctx.ids.id(), ref, now],
  );
  await run(
    env.DB,
    `INSERT INTO carrier_environments(id,org_id,mode,carrier_id,slot,system,tag_id,state)
    VALUES (?,?,'test',?,1,'uid',?,'commissioned')`,
    [subject.credentialId, org, carrier, tag],
  );
  await run(
    env.DB,
    `INSERT INTO carrier_assignments(id,org_id,mode,carrier_id,generation,kind,loan_ref,starts_at,ends_at)
    VALUES (?,?,'test',?,1,'loan',?,?,?)`,
    [subject.assignmentId, org, carrier, ctx.ids.id(), now, now + 7_200_000],
  );
  await run(
    env.DB,
    `INSERT INTO credential_bindings(id,org_id,mode,carrier_id,assignment_id,assignment_generation,
    credential_id,pass_id,owner_generation,credential_generation,state)
    VALUES (?,?,'test',?,?,1,?,?,?,?,'active')`,
    [
      subject.bindingId,
      org,
      carrier,
      subject.assignmentId,
      subject.credentialId,
      pass.id,
      subject.ownerGeneration,
      subject.credentialGeneration,
    ],
  );
  const req: RecordRequest = {
    scope: i.scope,
    subjects: [subject],
    bindingId: subject.bindingId,
    jobId: ctx.ids.id(),
    step: 1,
    uid,
    kid: 0,
    layout: { chip: 'ntag213', linkBytes: 45, preservedBytes: 5, availableBytes: 144 },
  };
  return { ctx, admin, req, pass, tag, carrier };
}
