import { beforeAll, describe, expect, it } from 'vitest';
import { limitSuite, refusedBy, setLimit } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type RuleKit, ruleKit } from './test-kit.ts';

let kit: RuleKit;
beforeAll(async () => {
  kit = await ruleKit();
  await run(kit.env.DB, 'DELETE FROM message_rules');
});

const active = async (mode = 'live') =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM message_rules WHERE org_id = ? AND mode = ? AND state = 'on'",
      [kit.org.id, mode],
    )
  )?.n ?? 0;

limitSuite('active automatic messages', async () => ({
  db: kit.env.DB,
  orgId: kit.org.id,
  key: 'messages.rules',
  create: async () => refusedBy(await kit.send('POST', '/message-rules', kit.ruleBody())),
  count: () => active(),
}));

describe('rule limit edges', () => {
  it('Stub (0) refuses an active rule and still saves a paused one; Test is not waived', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'messages.rules', 0);
    const refused = await kit.send('POST', '/message-rules', kit.ruleBody());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'FEATURE_LIMIT_REACHED', limit: 0 });
    expect((await kit.send('POST', '/message-rules', kit.ruleBody({ on: false }))).status).toBe(
      201,
    );
    const test = await kit.api('/message-rules', {
      method: 'POST',
      headers: { ...kit.auth.admin({ mode: 'test' }), 'content-type': 'application/json' },
      body: JSON.stringify(kit.ruleBody()),
    });
    expect(test.status).toBe(403);
  });

  it('turning a paused rule on is refused at the cap', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'messages.rules', null);
    const paused = (await (
      await kit.send('POST', '/message-rules', kit.ruleBody({ on: false }))
    ).json()) as { id: string; version: number };
    await setLimit(kit.env.DB, kit.org.id, 'messages.rules', await active());
    const on = await kit.send('PUT', `/message-rules/${paused.id}`, {
      ...kit.ruleBody(),
      version: paused.version,
    });
    expect(on.status).toBe(403);
    expect(await on.json()).toMatchObject({ code: 'FEATURE_LIMIT_REACHED' });
  });

  it('an already-on rule can still be edited after a downgrade puts the org over cap', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'messages.rules', null);
    const on = (await (await kit.send('POST', '/message-rules', kit.ruleBody())).json()) as {
      id: string;
      version: number;
    };
    await setLimit(kit.env.DB, kit.org.id, 'messages.rules', 0);
    const saved = await kit.send('PUT', `/message-rules/${on.id}`, {
      ...kit.ruleBody({ name: 'Renamed' }),
      version: on.version,
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ name: 'Renamed' });
  });
});
