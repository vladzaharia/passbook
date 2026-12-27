import { expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { joinTemplate } from './join-test-fixtures.ts';
import { publicKit } from './public-test-fixtures.ts';

it('shows the signed-in check-in requirement before adding and binds its exact release to the form', async () => {
  const t = await publicKit(
    (id) => {
      const template = joinTemplate(id);
      template.resolved.manifest.scan = {
        actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in' }],
        profileChecks: [{ policyId: 'p', policyVersion: 1, required: true, askAt: 'first_scan' }],
      };
      return template;
    },
    (options) => setupKit({ ...options, approvedReleases: false }),
  );
  try {
    const { kit } = t;
    const db = kit.env.DB;
    const terms = JSON.stringify(sharingPolicyFixture);
    await run(
      db,
      `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
      VALUES (?,'test','p',1,?,'reviewer',?)`,
      [kit.org.id, terms, kit.clock.now()],
    );
    kit.testRelease = await approveAppleRelease(kit, { mode: 'test' });
    const link = await t.link({ mode: 'test', askEmail: false });
    const html = await (await t.get(link)).text();
    expect(html).toContain('Required for check-in');
    expect(html).toContain('At first scan');
    expect(html).toContain('Full name');
    expect(html).toContain('Staff review');
    expect(html).not.toContain('noticeDigest');
    const digest = /name="sharing" value="([^"]+)"/.exec(html)?.[1];
    expect(digest).toBeTruthy();
    expect((await t.post(link, { sharing: 'stale' })).status).toBe(422);
    expect((await t.post(link)).status).toBe(422);
    expect((await t.post(link, { sharing: digest ?? null })).status).toBe(303);
    expect(
      await all(db, 'SELECT required,ask_at,terms_json FROM pass_profile_policies WHERE org_id=?', [
        kit.org.id,
      ]),
    ).toEqual([{ required: 1, ask_at: 'first_scan', terms_json: terms }]);
    expect(await all(db, 'SELECT id FROM profile_decisions WHERE org_id=?', [kit.org.id])).toEqual(
      [],
    );
  } finally {
    t.restore();
  }
});
