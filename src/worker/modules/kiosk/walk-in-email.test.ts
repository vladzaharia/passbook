import { beforeEach, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { recoverIssuanceDeliveries } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { openBody } from '../sandbox/captured-body.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
beforeEach(async () => {
  fx = await setupWalkIn();
});

const outbox = (db: D1Database) =>
  all<{ id: string; state: string; payload: string; error_code: string | null }>(
    db,
    "SELECT id, state, payload, error_code FROM outbox WHERE kind = 'email'",
  );

describe.each(['email', 'both'] as const)('handoff %s', (handoff) => {
  for (const mode of ['live', 'test'] as const) {
    it(`${mode}: the pass is created and the mail is queued to the typed address only`, async () => {
      const before = new Set((await outbox(fx.kit.env.DB)).map((r) => r.id));
      const headers = await fx.pair([], { mode }, { handoff });
      const res = await fx.kit.post(headers, '/kiosk/walk-in', fx.body({ acceptances: [] }));
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await res.json()).toMatchObject({
        screen: 'welcome',
        maskedEmail: expect.any(String),
      });
      const ctx = jobCtxOf(fx.kit);
      await recoverIssuanceDeliveries(ctx);
      const rows = (await outbox(fx.kit.env.DB)).filter((r) => !before.has(r.id));
      expect(rows).toHaveLength(1);
      expect(JSON.parse(rows[0]?.payload ?? '{}')).toMatchObject({
        to: 'zelda.q@example.com',
        attach: false,
      });
      await handleEmailSend({ kind: 'email.send', outboxId: rows[0]?.id ?? '' }, ctx);
      const sent = (await outbox(fx.kit.env.DB)).filter((r) => r.id === rows[0]?.id);
      expect(sent[0]?.state).toBe('sent');
      const captured = await all<{ id: string; org_id: string; recipient: string; text: string }>(
        fx.kit.env.DB,
        'SELECT id, org_id, recipient, text FROM captured_emails WHERE outbox_id = ?',
        [rows[0]?.id ?? ''],
      );
      expect(captured.map((c) => c.recipient)).toEqual(
        mode === 'test' ? ['zelda.q@example.com'] : [],
      );
      // An address typed at a device is unverified: the mail says why it came, as a join card's does.
      const c = captured[0];
      if (mode === 'test' && c)
        expect(await openBody(fx.kit.env, c.id, c.org_id, c.text)).toContain(
          "Didn't? Ignore this email.",
        );
    });
  }
});
