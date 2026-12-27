import { makeSession } from '../../../../test/helpers/index.ts';
import type {
  CredentialOfflineScope,
  RecordSnapshot,
  RecordTrustProposal,
} from '../../../shared/contracts/credential-offline.ts';
import { type RecordSubject, subjectsDigest } from '../../../shared/credential-offline-subjects.ts';
import { run } from '../../platform/db.ts';
import { resolveSession } from '../auth/sessions.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import type { keysetFixture } from './keysets-test-fixtures.ts';
import type { RecordRequest } from './record-issuer.ts';
import { tagRef } from './tag-ref.ts';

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
) {
  const { ctx, env, clock, fx } = f.kit;
  const org = i.scope.orgId;
  const now = clock.now();
  const token = await makeSession(fx, {
    userId: i.admin.user.id,
    roles: ['user'],
    amr: 'oidc',
    authTime: now,
  });
  const session = await resolveSession(env, clock, token.cookieValue);
  if (!session) throw new Error('Missing issuer session.');
  const admin = await tenantAuthorityOf(ctx, { ...session, mode: 'test' }, org, 'org:manage');
  if (admin.kind !== 'session') throw new Error('A personal administrator is required.');
  await approveAppleRelease(f.kit, { orgId: org, mode: 'test' });
  const pass = await f.kit.pass({ orgId: org, mode: 'test' });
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
  await i.approve('/trust', i.proposal);
  await i.approve(
    '',
    await signed(i, true, await subjectsDigest(i.scope, [subject]), pass.templateId),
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
  const key = i.privateKeys.get(0);
  if (!key) throw new Error('Missing fixture key.');
  const custody = {
    sign: async ({ input }: { input: Uint8Array }) =>
      new Uint8Array(
        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, input as BufferSource),
      ),
  };
  return { ctx, admin, req, custody, pass, tag, carrier };
}
