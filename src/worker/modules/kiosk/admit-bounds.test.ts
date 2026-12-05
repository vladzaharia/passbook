import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { kit } from '../scan/act-test-fixtures.ts';
import { code } from '../scan/help-raise-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { held, raiseAdmit, scanAs, setupAdmit } from './admit-test-fixtures.ts';

beforeAll(setupAdmit);

describe('kiosk_admit bounds', () => {
  it('names only the latest scan of the kiosk, not an older refused one', async () => {
    const h = await held();
    kit.clock.advance(1_000);
    await scanAs(h.k.headers, h.pass, key());
    const res = await raiseAdmit(h.k.headers, h.scanId);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('HELP_NOT_NEEDED');
  });

  it('keeps who approved and when after the requester withdraws the grant', async () => {
    const h = await held();
    await h.approve();
    const before = await first<{ decided_at: number; resolved_by: string | null }>(
      kit.env.DB,
      'SELECT decided_at, resolved_by FROM scan_help_requests WHERE id = ?',
      [h.id],
    );
    kit.clock.advance(5_000);
    const res = await kit.post(h.k.headers, `/help/${h.id}/cancel`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await first<{ state: string; decided_at: number; resolved_by: string | null }>(
      kit.env.DB,
      'SELECT state, decided_at, resolved_by FROM scan_help_requests WHERE id = ?',
      [h.id],
    );
    expect(after).toMatchObject({ state: 'cancelled', ...before });
    const audit = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan.help.withdrawn' AND target_id = ?",
      [h.id],
    );
    expect(audit?.n).toBe(1);
  });

  it('the remote approval needs a Manager when the kiosk override role is Manager', async () => {
    const needs = async (id: string) =>
      (
        await first<{ needs: string }>(
          kit.env.DB,
          'SELECT needs FROM scan_help_requests WHERE id = ?',
          [id],
        )
      )?.needs;
    const plain = await held({}, 'desk');
    const strict = await held({ kioskOverrideRole: 'manager' }, 'desk');
    expect(await needs(plain.id)).toBe('desk');
    expect(await needs(strict.id)).toBe('manager');
  });

  it('caps how often one kiosk raises an admit request in the window', async () => {
    const h = await held();
    let id = h.id;
    for (let i = 0; i < 4; i += 1) {
      expect((await kit.post(h.k.headers, `/help/${id}/cancel`, {})).status).toBe(200);
      kit.clock.advance(31_000);
      const res = await raiseAdmit(h.k.headers, h.scanId);
      expect(res.status, await res.clone().text()).toBe(200);
      id = ((await res.json()) as { id: string }).id;
    }
    expect((await kit.post(h.k.headers, `/help/${id}/cancel`, {})).status).toBe(200);
    kit.clock.advance(31_000);
    const over = await raiseAdmit(h.k.headers, h.scanId);
    expect(await code(over)).toBe('HELP_LIMIT');
  });
});
