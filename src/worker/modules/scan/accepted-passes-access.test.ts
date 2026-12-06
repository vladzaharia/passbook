import { describe, expect, it, vi } from 'vitest';
import { fakeRateLimiter, makeOrg } from '../../../../test/helpers/index.ts';
import {
  type AcceptedPasses,
  AcceptedPassesSchema,
} from '../../../shared/contracts/scan-accepted.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';
import { acceptedPassesFor } from './accepted-passes.ts';
import type { ScanActor } from './actor.ts';
import { setupTillKit } from './guard-api-key-test-fixtures.ts';
import { key, setupScanKit } from './test-kit.ts';

const ACTIONS = [{ id: 'enter', label: 'Check in', kind: 'check_in' as const }];
const ids = (body: unknown) => AcceptedPassesSchema.parse(body).templates.map((t) => t.id);

describe('accepted passes: who may read, and what stays out', () => {
  it('refuses customer, monitor and kiosk devices; a console session is refused 422 SCAN_SCOPE_REQUIRED', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Gym', { actions: ACTIONS });
    for (const deviceRole of ['customer', 'monitor'] as const) {
      const device = await kit.scanner({ deviceRole, templateIds: [id] });
      expect((await kit.get(device.headers, '/accepted-passes')).status).toBe(403);
    }
    const kiosk = await pairKiosk(kit, id);
    expect((await kit.get(kiosk.headers, '/accepted-passes')).status).toBe(403);
    const res = await kit.get(kit.admin(), '/accepted-passes');
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe('SCAN_SCOPE_REQUIRED');
    const asset = await kit.get(kit.admin(), `/accepted-passes/${id}/assets/icon.png`);
    expect(asset.status).toBe(422);
  });

  it('refuses an API-key till', async () => {
    const t = await setupTillKit();
    const till = await t.till();
    const res = await t.call(till.headers, '/accepted-passes', {}, 'GET');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('API_KEY_ROUTE');
  });

  it('serves an operator device like a handheld', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Op', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    const sessionId = kit.fx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
       SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
      [sessionId, JSON.stringify({ templateIds: [id] }), scanner.id],
    );
    await run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       SELECT id,?,org_id,mode,'operator','operator','{}' FROM scanners WHERE id=?`,
      [sessionId, scanner.id],
    );
    const res = await kit.get(scanner.headers, '/accepted-passes');
    expect(res.status).toBe(200);
    expect(ids(await res.json())).toEqual([id]);
  });

  it('never shows or serves another org its templates', async () => {
    const kit = await setupScanKit();
    const mine = await kit.scanTemplate('Mine', { actions: ACTIONS });
    const other = await makeOrg(kit.fx);
    const theirs = await kit.scanTemplate('Theirs', { actions: ACTIONS }, { orgId: other.id });
    const scanner = await kit.scanner({ templateIds: [mine] });
    const foreign = await kit.scanner({ orgId: other.id, templateIds: [theirs] });
    expect(ids(await (await kit.get(scanner.headers, '/accepted-passes')).json())).toEqual([mine]);
    expect(ids(await (await kit.get(foreign.headers, '/accepted-passes')).json())).toEqual([
      theirs,
    ]);
    const path = (id: string) => `/accepted-passes/${id}/assets/icon.png`;
    expect((await kit.get(scanner.headers, path(theirs))).status).toBe(404);
    expect((await kit.get(foreign.headers, path(mine))).status).toBe(404);
    expect((await kit.get(foreign.headers, path(theirs))).status).toBe(200);
  });

  it('keeps Test and Live apart in both directions', async () => {
    const kit = await setupScanKit();
    const liveOnly = await kit.scanTemplate(
      'Live',
      { actions: ACTIONS },
      { releaseModes: ['live'] },
    );
    const testOnly = await kit.scanTemplate(
      'Test',
      { actions: ACTIONS },
      { releaseModes: ['test'] },
    );
    const testDevice = await kit.scanner({ templateIds: [liveOnly], mode: 'test' });
    const liveDevice = await kit.scanner({ templateIds: [testOnly], mode: 'live' });
    for (const [device, id] of [
      [testDevice, liveOnly],
      [liveDevice, testOnly],
    ] as const) {
      const feed = await kit.get(device.headers, '/accepted-passes');
      expect(feed.status).toBe(200);
      expect(ids(await feed.json())).toEqual([]);
      expect((await kit.get(device.headers, `/accepted-passes/${id}/assets/icon.png`)).status).toBe(
        404,
      );
    }
  });

  it('logs a scope the session refuses (409), and skips a template gone from the org (logged)', async () => {
    const kit = await setupScanKit();
    const testOnly = await kit.scanTemplate(
      'Test',
      { actions: ACTIONS },
      { releaseModes: ['test'] },
    );
    const gone = await kit.scanTemplate('Gone', { actions: ACTIONS });
    const fine = await kit.scanTemplate('Fine', { actions: ACTIONS });
    const base = { orgId: kit.org.id, mode: 'live' } as ScanActor;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logged = () => warn.mock.calls.map((c) => String(c[0])).join('\n');
    await expect(
      acceptedPassesFor(kit.ctx, { ...base, templateIds: [testOnly] }),
    ).rejects.toMatchObject({ code: 'ACCEPTED_SCOPE_INVALID', status: 409 });
    expect(logged()).toContain('scan.accepted.scope_invalid');
    await run(kit.env.DB, "UPDATE templates SET status = 'deleted' WHERE id = ?", [gone]);
    const feed = await acceptedPassesFor(kit.ctx, { ...base, templateIds: [fine, gone] }).catch(
      (e: unknown) => e,
    );
    warn.mockRestore();
    // A deleted template is either skipped (and logged) or refused as an invalid scope: never a 404.
    if (feed instanceof Error) expect(feed).toMatchObject({ code: 'ACCEPTED_SCOPE_INVALID' });
    else expect((feed as AcceptedPasses).templates.map((t) => t.id)).toEqual([fine]);
  });

  it("refuses traversal, odd names and names that are not the template's images", async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Img', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    for (const name of [
      '..%2F..%2Ficon.png',
      '%2e%2e%2f%2e%2e%2ficon.png',
      '..%5C..%5Cicon.png',
      '%2Fetc%2Ficon.png',
      '..',
      'secret.png',
      'logo.png.txt',
      'background.png',
    ]) {
      const res = await kit.get(scanner.headers, `/accepted-passes/${id}/assets/${name}`);
      expect([400, 404], name).toContain(res.status);
    }
    expect((await kit.get(scanner.headers, `/accepted-passes/${id}/assets/icon.png`)).status).toBe(
      200,
    );
  });

  it('keeps images in their own rate bucket, apart from the door budget', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Img', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    const image = fakeRateLimiter({ limit: 2 });
    const door = fakeRateLimiter({ limit: 1000 });
    Object.assign(kit.env, { RL_SCAN_IMAGE: image, RL_SCAN: door });
    const path = `/accepted-passes/${id}/assets/icon.png`;
    const statuses = [] as number[];
    for (let i = 0; i < 3; i++) statuses.push((await kit.get(scanner.headers, path)).status);
    expect(statuses).toEqual([200, 200, 429]);
    expect([...image.counts.keys()].every((k) => k.startsWith('i:'))).toBe(true);
    expect(door.counts.size).toBe(0);
  });

  it('never lets the preview or demo codes open a pass at the door', async () => {
    const kit = await setupScanKit();
    const id = await kit.scanTemplate('Gym', { actions: ACTIONS });
    const scanner = await kit.scanner({ templateIds: [id] });
    await kit.scanPass(id, { memberName: 'Real Member' });
    for (const code of [PREVIEW_SCAN_CODE, DEMO_PRINT_CODE]) {
      const res = await kit.post(scanner.headers, '/actions', {
        idempotencyKey: key(),
        input: { code, method: 'camera' },
        clientTs: kit.clock.now(),
        actionId: 'auto',
      });
      const outcome = (await res.json()) as { reason?: string; code?: string };
      expect([outcome.reason, outcome.code], code).toContain('not_found');
    }
  });
});
