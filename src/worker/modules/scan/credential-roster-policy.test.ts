import { describe, expect, it } from 'vitest';
import { makeScanEvent } from '../../../../test/helpers/index.ts';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { run } from '../../platform/db.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { captureScanEpochs } from './authority-checks.ts';
import { syncBatch } from './batch.ts';
import { credentialFixture, queuedRead } from './credential-roster-test-fixtures.ts';
import { scannerEpochsOf } from './repo-device.ts';
import { getEvent } from './repo-scope.ts';
import { gateScopes, rosterFor } from './roster.ts';

describe.each([false, true])('compact Basic with standalone=%s', (standalone) => {
  it('requires explicit permission and preserves the ordinary offline list', async () => {
    const f = await keysetFixture();
    const a = await credentialFixture(f, standalone);
    const { ctx, actor } = a;
    const allowed = actor.settings;
    const download = await a.refresh();
    if (!download) throw new Error('Missing initial roster.');
    const queue = await queuedRead(a, download);
    const blocked = [
      { tags: {} },
      { tags: { confirmBasic: 'staff' } },
      { tags: { confirmBasic: 'manager' } },
      { tags: { confirmBasic: 'none', types: ['other-type'] } },
      { checkIn: { mode: 'single' } },
      { checkIn: { acceptedCodes: ['secure-nfc'] } },
    ];
    for (const [index, policy] of blocked.entries()) {
      const request = await queue(index + 1);
      actor.settings = ScannerSettingsSchema.parse({ ...allowed, ...policy });
      expect(await a.refresh()).toBeNull();
      const ordinary = await rosterFor(ctx, actor, null, null);
      expect(ordinary.credentialDownload).toBeUndefined();
      expect(ordinary.entries).toEqual(expect.any(Array));
      const result = await syncBatch(ctx, actor, request);
      expect(result.items[0]?.tag).toMatchObject({
        disposition: 'rejected',
        decidedLevel: 'basic',
        sequence: index + 1,
      });
    }
    actor.settings = allowed;
    const restored = await a.refresh();
    expect(restored?.roster.manifest.count).toBe(standalone ? 0 : 1);
    const result = await syncBatch(ctx, actor, await queue(blocked.length + 1));
    expect(result.items[0]?.tag?.disposition).toBe('verified');
  });

  it('requires the compact grant even with a valid ordinary roster stamp', async () => {
    const a = await credentialFixture(await keysetFixture(), standalone);
    const download = await a.refresh();
    if (!download) throw new Error('Missing initial roster.');
    const queue = await queuedRead(a, download);
    const { manifest, pages } = download.roster;
    const permit = manifest.standalonePermit ?? pages[0]?.subjects[0]?.permit;
    if (!permit) throw new Error('Missing compact permit.');
    const { actor, ctx, pass } = a;
    for (const [index, grant] of [
      undefined,
      { permit: '0'.repeat(32), until: manifest.expiresAt },
      { permit, until: manifest.expiresAt + 1 },
      { permit, until: manifest.issuedAt },
    ].entries()) {
      const request = await queue(index + 1, { grant });
      const result = await syncBatch(ctx, actor, request);
      expect(result.items[0]?.tag?.disposition).toBe('rejected');
    }
    const accepted = await syncBatch(ctx, actor, await queue(5));
    expect(accepted.items[0]?.tag?.disposition).toBe('verified');
    const late = await queue(6);
    await run(
      ctx.env.DB,
      `INSERT INTO scan_gates(pass_id,action_id,scope,org_id,mode,template_id,kind,state,count,first_at,last_at,last_scan_id)
       VALUES (?,'entry',?,?,'test',?,'check_in','in',1,?,?,?)`,
      [
        pass.id,
        gateScopes(actor, a.now)[0]!,
        actor.orgId,
        pass.templateId,
        a.now,
        a.now,
        ctx.ids.id(),
      ],
    );
    if (!standalone) expect((await a.refresh())?.roster.manifest.count).toBe(0);
    expect((await syncBatch(ctx, actor, late)).items[0]?.tag?.disposition).toBe('rejected');
  });

  it('rechecks the pass rule after a valid download and before accepting a queued receipt', async () => {
    const a = await credentialFixture(await keysetFixture(), standalone);
    const { ctx, actor, pass } = a;
    const download = await a.refresh();
    if (!download) throw new Error('Missing initial roster.');
    const queue = await queuedRead(a, download);
    const request = await queue(1);
    await run(
      ctx.env.DB,
      'INSERT INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, ?, ?)',
      [pass.id, actor.orgId, JSON.stringify({ mode: 'single' }), ctx.clock.now()],
    );
    const changed = await a.refresh();
    if (standalone) expect(changed).toBeNull();
    else expect(changed?.roster.manifest.count).toBe(0);
    const result = await syncBatch(ctx, actor, request);
    expect(result.items[0]?.tag?.disposition).toBe('rejected');
    expect(await syncBatch(ctx, actor, request)).toEqual(result);
  });
});

it('withholds catalog-only Basic for an event or a mixed scope', async () => {
  const f = await keysetFixture();
  const a = await credentialFixture(f, true);
  const { ctx, actor } = a;
  const download = await a.refresh();
  if (!download || !actor.scanner) throw new Error('Missing initial roster or scanner.');
  const queue = await queuedRead(a, download);
  const [first, second] = await Promise.all([queue(1), queue(2)]);
  const { id } = await makeScanEvent(f.kit.fx, {
    orgId: actor.orgId,
    mode: 'test',
    templateIds: actor.templateIds,
  });
  const event = await getEvent(ctx.env.DB, actor.orgId, id);
  if (!event) throw new Error('Missing event.');
  const epochs = scannerEpochsOf(actor.scanner);
  actor.event = event;
  await captureScanEpochs(ctx.env.DB, actor, epochs);
  expect(await a.refresh()).toBeNull();
  expect((await syncBatch(ctx, actor, first)).items[0]?.tag?.disposition).toBe('rejected');
  actor.event = null;
  actor.events = [{ event, templateIds: actor.templateIds }];
  actor.entryTemplateIds = actor.templateIds;
  await captureScanEpochs(ctx.env.DB, actor, epochs);
  expect(await a.refresh()).toBeNull();
  expect((await syncBatch(ctx, actor, second)).items[0]?.tag?.disposition).toBe('rejected');
});

it('uses the admitting event for mixed downloads and receipts and expires at the next change', async () => {
  const f = await keysetFixture();
  const a = await credentialFixture(f);
  const { ctx, actor, now } = a;
  const { id } = await makeScanEvent(f.kit.fx, {
    orgId: actor.orgId,
    mode: 'test',
    templateIds: actor.templateIds,
    closesAt: now + 60_000,
  });
  const event = await getEvent(ctx.env.DB, actor.orgId, id);
  if (!event || !actor.scanner) throw new Error('Missing event or scanner.');
  actor.events = [{ event, templateIds: actor.templateIds }];
  actor.entryTemplateIds = actor.templateIds;
  await captureScanEpochs(ctx.env.DB, actor, scannerEpochsOf(actor.scanner));
  const download = await a.refresh();
  if (!download) throw new Error('Missing initial roster.');
  expect(download.roster.manifest).toMatchObject({ count: 1, expiresAt: event.closesAt });
  const queue = await queuedRead(a, download);
  expect((await syncBatch(ctx, actor, await queue(1))).items[0]?.tag?.disposition).toBe('verified');
  const receipt = await queue(2);
  event.acceptedCodes = ['secure-nfc'];
  expect((await a.refresh())?.roster.manifest.count).toBe(0);
  expect((await syncBatch(ctx, actor, receipt)).items[0]?.tag?.disposition).toBe('rejected');
  event.acceptedCodes = null;
  event.capacity = 50;
  expect((await a.refresh())?.roster.manifest.count).toBe(0);
  event.capacity = null;
  event.reentry = true;
  expect((await a.refresh())?.roster.manifest.count).toBe(0);
  event.opensAt = now + 30_000;
  expect((await a.refresh())?.roster.manifest).toMatchObject({
    count: 1,
    expiresAt: event.opensAt,
  });
  actor.entryTemplateIds = [];
  expect((await a.refresh())?.roster.manifest.count).toBe(0);
});
it('checks the admitting event’s day and refreshes at its local midnight', async () => {
  const f = await keysetFixture();
  f.kit.clock.set(Date.UTC(2026, 5, 2, 6, 55));
  const a = await credentialFixture(f);
  const { ctx, actor, pass, now } = a;
  const { id } = await makeScanEvent(f.kit.fx, {
    orgId: actor.orgId,
    mode: 'test',
    templateIds: actor.templateIds,
  });
  await run(ctx.env.DB, "UPDATE scan_events SET time_zone='America/Los_Angeles' WHERE id=?", [id]);
  const event = await getEvent(ctx.env.DB, actor.orgId, id);
  if (!event || !actor.scanner) throw new Error('Missing event or scanner.');
  actor.timeZone = 'UTC';
  actor.events = [{ event, templateIds: actor.templateIds }];
  actor.entryTemplateIds = actor.templateIds;
  await captureScanEpochs(ctx.env.DB, actor, scannerEpochsOf(actor.scanner));
  const download = await a.refresh();
  if (!download) throw new Error('Missing roster.');
  expect(download.roster.manifest).toMatchObject({
    count: 1,
    expiresAt: Date.UTC(2026, 5, 2, 7),
  });
  const queue = await queuedRead(a, download);
  await run(
    ctx.env.DB,
    `INSERT INTO scan_gates(pass_id,action_id,scope,org_id,mode,template_id,kind,state,count,first_at,last_at,last_scan_id)
       VALUES (?,'entry','day:2026-06-02',?,'test',?,'check_in','in',1,?,?,?)`,
    [pass.id, actor.orgId, pass.templateId, now, now, ctx.ids.id()],
  );
  // The admitting venue is still on June 1. The scanner's June 2 gate cannot block it.
  expect((await a.refresh())?.roster.manifest.count).toBe(1);
  expect((await syncBatch(ctx, actor, await queue(1))).items[0]?.tag?.disposition).toBe('verified');
  const late = await queue(2);
  await run(
    ctx.env.DB,
    `INSERT INTO scan_gates(pass_id,action_id,scope,org_id,mode,template_id,kind,state,count,first_at,last_at,last_scan_id)
       VALUES (?,'entry','day:2026-06-01',?,'test',?,'check_in','in',1,?,?,?)`,
    [pass.id, actor.orgId, pass.templateId, now, now, ctx.ids.id()],
  );
  expect((await a.refresh())?.roster.manifest.count).toBe(0);
  expect((await syncBatch(ctx, actor, late)).items[0]?.tag?.disposition).toBe('rejected');
});
it('checks the winning event gate even when another open event takes the same template', async () => {
  const f = await keysetFixture();
  const a = await credentialFixture(f);
  const { actor, ctx, pass, now } = a;
  const entry = async (minutes: number) => {
    const { id } = await makeScanEvent(f.kit.fx, {
      orgId: actor.orgId,
      mode: 'test',
      templateIds: actor.templateIds,
      closesAt: now + minutes * 60_000,
    });
    const event = await getEvent(ctx.env.DB, actor.orgId, id);
    if (!event) throw new Error('Missing event.');
    return { event, templateIds: actor.templateIds };
  };
  const gate = (id: string) =>
    run(
      ctx.env.DB,
      `INSERT INTO scan_gates(pass_id,action_id,scope,org_id,mode,template_id,kind,state,count,first_at,last_at,last_scan_id)
        VALUES (?,'entry',?,?,'test',?,'check_in','in',1,?,?,?)`,
      [pass.id, `event:${id}`, actor.orgId, pass.templateId, now, now, ctx.ids.id()],
    );
  const later = await entry(5);
  const first = await entry(2);
  if (!actor.scanner) throw new Error('Missing scanner.');
  actor.events = [later, first];
  actor.entryTemplateIds = [];
  await captureScanEpochs(ctx.env.DB, actor, scannerEpochsOf(actor.scanner));
  await gate(later.event.id);
  const download = await a.refresh();
  if (!download) throw new Error('Missing initial roster.');
  expect(download.roster.manifest.count).toBe(1);
  const queue = await queuedRead(a, download);
  expect((await syncBatch(ctx, actor, await queue(1))).items[0]?.tag?.disposition).toBe('verified');
  const queued = await queue(2);
  await gate(first.event.id);
  expect((await a.refresh())?.roster.manifest.count).toBe(0);
  expect((await syncBatch(ctx, actor, queued)).items[0]?.tag?.disposition).toBe('rejected');
});
