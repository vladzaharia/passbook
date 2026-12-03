import { beforeAll, describe, expect, it } from 'vitest';
import { linkToken, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { runJob } from '../../jobs/registry.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { listMyPasses } from './service.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

async function linkedPass() {
  const user = await makeUser(kit.fx);
  const pass = await kit.pass({ holderEmail: user.primaryEmail });
  const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
  const link = () =>
    run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [kit.fx.ids.id(), kit.org.id, staff.id, pass.id, kit.clock.now()],
    );
  return { user, pass, link };
}

describe('/me for a linked badge pass', () => {
  it('has no page or asset URL, and the token is nowhere in the list', async () => {
    const { user, pass, link } = await linkedPass();
    const plain = async () => {
      const page = await listMyPasses(kit.ctx, user.id, { limit: 10 });
      return page.items.find((item) => item.id === pass.id);
    };
    const token = await linkToken(kit.env, pass);
    const before = await plain();
    expect(before?.pageUrl).toContain(token);
    expect(before?.assetBaseUrl).toContain(token);
    await link();
    const after = await plain();
    expect(after).toMatchObject({ pageUrl: null, assetBaseUrl: null });
    expect(JSON.stringify(after)).not.toContain(token);
  });
});

describe('the holder mail job for a linked badge pass', () => {
  it.each(['lost_phone', 'codes_replaced', 'channel_off'] as const)(
    'sends no mail for %s',
    async (reason) => {
      const { pass, link } = await linkedPass();
      await link();
      await runJob(
        { kind: 'pass.holder_mail', passId: pass.id, userId: pass.ownerUserId, reason },
        jobCtxOf(kit),
      );
      const mails = await all(
        kit.env.DB,
        "SELECT id FROM outbox WHERE pass_id = ? AND kind = 'email'",
        [pass.id],
      );
      expect(mails).toHaveLength(0);
      expect(kit.mailer.sent).toHaveLength(0);
    },
  );
});
