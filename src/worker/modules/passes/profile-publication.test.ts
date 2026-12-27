import { expect, it } from 'vitest';
import { makeSession, makeUser, persistTemplate } from '../../../../test/helpers/index.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { all, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { approveAppleRelease, grantKitMembership } from './apple-release-test-fixtures.ts';
import { createPassRow } from './create.ts';
import { tenantAuthorityOf } from './http.ts';
import { setupKit, TINY_PNG } from './pass-test-fixtures.ts';
import { sharingPolicyFixture } from './profile-policies-test-fixture.ts';

it('publishes all four combinations and preserves every pin when a template drops sharing', async () => {
  const kit = await setupKit({ approvedReleases: false });
  const db = kit.env.DB;
  const operator = await makeUser(kit.fx);
  await grantKitMembership(kit, kit.org.id, operator.id, ['org_admin']);
  const login = await makeSession(kit.fx, { userId: operator.id });
  const user = await createSessionStore(kit.env, kit.clock).resolve(login.cookieValue);
  if (!user) throw new Error('No issuer session');
  const authority = await tenantAuthorityOf(
    kit.ctx,
    { ...user, mode: 'test' },
    kit.org.id,
    'passes:operate',
  );
  const terms = JSON.stringify(sharingPolicyFixture);
  await run(
    db,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
  VALUES (?,'test','p',1,?,'reviewer',?)`,
    [kit.org.id, terms, kit.clock.now()],
  );
  const checks = [
    { required: false, askAt: 'when_added' },
    { required: true, askAt: 'when_added' },
    { required: false, askAt: 'first_scan' },
    { required: true, askAt: 'first_scan' },
  ] as const;
  const templateId = kit.template.id;
  const pins = (passId: string) =>
    all(
      db,
      'SELECT release_id, policy_version, terms_json,required, ask_at FROM pass_profile_policies WHERE pass_id=?',
      [passId],
    );
  const issued = [];
  for (const [i, choice] of [...checks, undefined].entries()) {
    const version = `v${i + 2}`;
    const resolved = kit.registry.add({
      id: templateId,
      version,
      orgId: kit.template.orgId,
      manifest: {
        ...kit.template.manifest,
        scan: {
          actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in' }],
          ...(choice ? { profileChecks: [{ ...choice, policyId: 'p', policyVersion: 1 }] } : {}),
        },
      },
      passJson: structuredClone(kit.template.passJson) as PassJson,
      assets: { 'icon.png': TINY_PNG },
    });
    await persistTemplate(kit.fx, resolved, { registry: kit.registry });
    const release = await approveAppleRelease(kit, { templateId, version, mode: 'test' });
    if (choice?.required)
      await expect(kit.pass({ mode: 'test' })).rejects.toMatchObject({
        code: 'TEMPLATE_RELEASE_CONFLICT',
      });
    const pass = await createPassRow(kit.ctx, {
      orgId: kit.org.id,
      templateId,
      templateVersion: version,
      releaseId: release.id,
      releaseGeneration: release.generation,
      mode: 'test',
      input: { memberName: 'Synthetic member' },
      source: 'manual',
      execution: { kind: 'tenant', authority },
      actor: { type: 'user', id: operator.id },
    });
    expect(pass.releaseId).toBe(release.id);
    const expected = choice
      ? [
          {
            release_id: release.id,
            policy_version: 1,
            terms_json: terms,
            required: Number(choice.required),
            ask_at: choice.askAt,
          },
        ]
      : [];
    expect(await pins(pass.id)).toEqual(expected);
    issued.push({ id: pass.id, expected });
  }
  for (const pass of issued) expect(await pins(pass.id)).toEqual(pass.expected);
});

it.each([
  'optional history',
  'unknown audience',
  'unsupported assurance',
  'two staff checks',
  'separate receipt',
] as const)(
  'enforces the Test viewer and receipt boundaries at publication for %s',
  async (scenario) => {
    const kit = await setupKit({ approvedReleases: false });
    const staff = {
      ...sharingPolicyFixture,
      ...(scenario === 'optional history'
        ? { use: 'ongoing', updates: 'follow_updates', history: 'permitted_names' }
        : {}),
      ...(scenario === 'unknown audience' ? { audienceId: 'other' } : {}),
      ...(scenario === 'unsupported assurance' ? { assurance: 'verified' } : {}),
    };
    const policies = [staff];
    if (scenario === 'two staff checks' || scenario === 'separate receipt') {
      policies.push({
        ...sharingPolicyFixture,
        policyId: 'p2',
        familyId: 'f2',
        recipientId: 'r2',
        ...(scenario === 'separate receipt'
          ? {
              purpose: 'visit_receipt',
              outputs: ['email'],
              channel: 'email_delivery',
              assurance: 'endpoint',
              allowedRequired: [false],
              audienceId: 'beneficiary',
              audience: 'Beneficiary',
            }
          : {}),
      });
    }
    for (const policy of policies)
      await run(
        kit.env.DB,
        `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
          VALUES (?,'test',?,1,?,'reviewer',?)`,
        [kit.org.id, policy.policyId, JSON.stringify(policy), kit.clock.now()],
      );
    const id = kit.template.id;
    const resolved = kit.registry.add({
      id,
      version: 'v2',
      orgId: kit.template.orgId,
      manifest: {
        ...kit.template.manifest,
        scan: {
          actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in' }],
          profileChecks: policies.map((policy, i) => ({
            policyId: policy.policyId,
            policyVersion: 1,
            required: i === 0 && scenario === 'separate receipt',
            askAt: 'when_added',
          })),
        },
      },
      passJson: structuredClone(kit.template.passJson) as PassJson,
      assets: { 'icon.png': TINY_PNG },
    });
    await persistTemplate(kit.fx, resolved, { registry: kit.registry });
    const release = approveAppleRelease(kit, { templateId: id, version: 'v2', mode: 'test' });
    if (scenario === 'separate receipt')
      await expect(release).resolves.toMatchObject({ version: 'v2' });
    else await expect(release).rejects.toMatchObject({ code: 'TEMPLATE_RELEASE_CONFLICT' });
  },
);
