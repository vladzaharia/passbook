import { beforeAll, describe, expect, it } from 'vitest';
import { saveOrgSettings } from '../../../../test/helpers/index.ts';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { rotateLink } from './pass-service-delivery.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});
const actor = { type: 'user', id: 'admin-1' } as const;
const mails = (passId: string) =>
  all<{ payload: string }>(
    kit.env.DB,
    "SELECT payload FROM outbox WHERE kind = 'email' AND pass_id = ?",
    [passId],
  );

describe('rotate-link mail', () => {
  it('queues the new link to the holder', async () => {
    const pass = await kit.pass({ holderEmail: 'rotate-holder@example.com' });
    const links = await rotateLink(jobCtxOf(kit), actor, pass.id, null);
    expect(links.publicUrl).toBeTruthy();
    const rows = await mails(pass.id);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toMatchObject({ to: 'rotate-holder@example.com' });
  });

  it('returns the links when the mail is refused', async () => {
    const to = 'rotate-capped@example.com';
    const first = await kit.pass({ holderEmail: to });
    const second = await kit.pass({ holderEmail: to });
    await saveOrgSettings(
      kit.env.DB,
      kit.org.id,
      { 'email.recipientCapPerHour': 1 },
      kit.clock.now(),
    );
    clearSettingsCache(kit.env.DB);
    await rotateLink(jobCtxOf(kit), actor, first.id, null);
    const links = await rotateLink(jobCtxOf(kit), actor, second.id, null);
    expect(links.downloadUrl).toBeTruthy();
    expect(await mails(second.id)).toHaveLength(0);
  });
});
