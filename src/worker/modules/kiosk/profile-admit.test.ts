import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { key } from '../scan/test-kit.ts';
import { kioskDeskScenario } from './profile-desk-test-fixtures.ts';

const path = '/kiosk/staff/profile-desk/admit';
type Review = Awaited<ReturnType<typeof kioskDeskScenario>>;
function body(f: Review) {
  return { idempotencyKey: f.operationKey, caseId: f.caseId, continuation: f.continuation };
}
const count = (f: Review) =>
  first<{ n: number }>(
    f.db,
    "SELECT count(*) AS n FROM scans WHERE idempotency_key=? AND pass_id=? AND state='done' AND outcome='ok'",
    [f.operationKey, f.passId],
  );

it.each(['skip', 'save', 'view', 'anonymous', 'basic_skip', 'basic_save', 'basic_view'] as const)(
  'admits a kiosk guest once with the original operation after %s, including a lost response',
  async (action) => {
    const f = await kioskDeskScenario(action);
    const exact = body(f);
    for (const wrong of [{ caseId: key() }, { idempotencyKey: key() }, { continuation: key() }]) {
      const refused = await f.post(path, { ...exact, ...wrong });
      expect([403, 404, 409], await refused.clone().text()).toContain(refused.status);
    }
    expect(await count(f)).toEqual({ n: 0 });
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await f.post(path, exact);
      expect(result.status, await result.clone().text()).toBe(200);
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(await result.json()).toEqual({ screen: 'welcome', card: { band: 'in' } });
    }
    expect(await count(f)).toEqual({ n: 1 });
    if (action === 'anonymous') {
      expect(
        await first(f.db, 'SELECT count(*) AS n FROM profile_grant_fields WHERE pass_id=?', [
          f.passId,
        ]),
      ).toEqual({ n: 0 });
      expect(
        await first(
          f.db,
          'SELECT count(*) AS n FROM profile_checks WHERE suppressed=1 AND subject_id=(SELECT subject_id FROM profile_relationships WHERE pass_id=?)',
          [f.passId],
        ),
      ).toEqual({ n: 0 });
    }
    const admission = await first(
      f.db,
      `SELECT s.via,s.direction,s.method,s.action_kind FROM scans s
      JOIN profile_desk_cases c ON c.pass_id=s.pass_id AND s.staff_id=c.staff_id AND s.session_id=c.session_id AND s.scanner_id=c.scanner_id
      WHERE c.id=? AND s.idempotency_key=?`,
      [f.caseId, f.operationKey],
    );
    expect(admission).toEqual({
      via: 'kiosk_scan',
      direction: null,
      method: 'nfc',
      action_kind: 'check_in',
    });
  },
);

it.each(['expired', 'signed_out', 'card_replaced', 'missing_tap', 'changed_request'] as const)(
  'rejects a %s manager continuation without writing an admission',
  async (scenario) => {
    const f = await kioskDeskScenario(
      scenario === 'missing_tap' ? 'save' : scenario === 'changed_request' ? 'anonymous' : 'skip',
    );
    if (scenario === 'changed_request')
      await run(f.db, 'UPDATE profile_requests SET revision=revision+1 WHERE pass_id=?', [
        f.passId,
      ]);
    if (scenario === 'expired') f.kit.clock.advance(60_001);
    if (scenario === 'signed_out')
      await run(
        f.db,
        `UPDATE scanners SET staff_id=NULL,staff_since=NULL WHERE id=(
        SELECT scanner_id FROM profile_desk_cases WHERE id=?)`,
        [f.caseId],
      );
    if (scenario === 'card_replaced')
      await run(
        f.db,
        `UPDATE nfc_tag_sun SET ctr=ctr+1 WHERE tag_id=(
        SELECT p.tag_id FROM kiosk_profile_desk_cases k JOIN scan_presentations p ON p.id=k.presentation_id WHERE k.case_id=?)`,
        [f.caseId],
      );
    if (scenario === 'missing_tap')
      await run(f.db, 'DELETE FROM kiosk_profile_card_views WHERE view_id=?', [f.continuation]);
    const result = await f.post(path, body(f));
    if (result.status === 200) expect(await result.json()).toEqual({ screen: 'see_desk' });
    else expect([401, 403, 404, 409], await result.clone().text()).toContain(result.status);
    expect(await count(f)).toEqual({ n: 0 });
    const row = await first(
      f.db,
      scenario === 'missing_tap'
        ? 'SELECT used_at FROM profile_card_views WHERE id=?'
        : 'SELECT used_at FROM profile_check_exceptions WHERE id=?',
      [f.continuation],
    );
    expect(row).toEqual({ used_at: null });
  },
);
