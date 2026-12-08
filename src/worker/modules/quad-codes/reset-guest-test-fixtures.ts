import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { setupScanKit } from '../scan/test-kit.ts';
import { handleQuadReset } from './jobs.ts';
import { countResetGuests } from './repo-reset-guest.ts';

/** A scan kit with a kiosk, a guest-code template and the helpers a reset test needs. */
export async function setup() {
  const kit = await setupScanKit();
  const tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  const kiosk = (
    await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    })
  ).headers;
  const sent: { kind: string; after: string; resetId: string; orgId: string }[] = [];
  const ctx = jobCtxOf(kit);
  const queued = {
    ...ctx,
    env: {
      ...ctx.env,
      JOBS: {
        send: async (m: (typeof sent)[number]) => void sent.push(m),
        sendBatch: async () => undefined,
      },
    },
  } as unknown as typeof ctx;
  const screenOf = async (code: string) =>
    ((await (await kit.post(kiosk, '/kiosk/code', { code })).json()) as { screen: string }).screen;
  const live = (passId: string) =>
    all<{ gen: number }>(
      kit.env.DB,
      "SELECT gen FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
      [passId],
    );
  const start = async (mode: 'live' | 'test' = 'live', at?: number) => {
    const id = ctx.ids.id();
    const now = at ?? kit.clock.now();
    const total = await countResetGuests(kit.env.DB, kit.org.id, mode, now);
    await run(
      kit.env.DB,
      `INSERT INTO quad_resets (id, org_id, mode, started_at, total, done, failed, cursor, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, '', ?)`,
      [id, kit.org.id, mode, now, total, now],
    );
    sent.push({ kind: 'quad.reset', orgId: kit.org.id, resetId: id, after: '' });
    return { id, total };
  };
  const row = (id: string) =>
    first<{ total: number; done: number; failed: number; finished_at: number | null }>(
      kit.env.DB,
      'SELECT total, done, failed, finished_at FROM quad_resets WHERE id = ?',
      [id],
    );
  const drain = async () => {
    for (let i = 0; i < 20 && sent.length > 0; i += 1) {
      const job = sent.shift();
      if (job) await handleQuadReset(job as never, queued);
    }
  };
  const guest = async (mode: 'live' | 'test' = 'live') => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' }, { mode });
    return { pass, code: await mintGuest(kit, pass, kit.clock.now() + 86_400_000) };
  };
  return { kit, row, sent, queued, screenOf, live, start, drain, guest };
}
