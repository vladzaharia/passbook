import { beforeAll, describe, expect, it } from 'vitest';
import type { EventKind } from '../../../shared/contracts/events.ts';
import { run } from '../../platform/db.ts';
import { recordPassEvent } from '../events/record.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import type { Pass } from '../passes/repo.ts';
import { dailyCloseSpans } from './jobs-spans.ts';
import { closeEndedSpans, spansOfPass } from './repo-spans.ts';
import { SPAN_IDLE_MS } from './spans.ts';

const T0 = Date.UTC(2026, 6, 1);
const DAY = 86_400_000;
let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

type PassRef = Pick<Pass, 'id' | 'orgId' | 'mode'>;
const ev = (pass: PassRef, kind: EventKind, at: number, data: Record<string, string> = {}) =>
  recordPassEvent(kit.ctx, { orgId: pass.orgId, passId: pass.id, mode: pass.mode, kind, at, data });
const sql = (q: string, p: (string | number | null)[]) => run(kit.env.DB, q, p);
const voidIt = (p: PassRef, at: number) =>
  sql("UPDATE passes SET status = 'voided', modified_at = ? WHERE id = ?", [at, p.id]);
const setExpiry = (p: PassRef, version: number, iso: string | null, at = T0) =>
  sql(
    `INSERT INTO pass_versions (pass_id, version, template_version, personalization, pass_json, cause, created_at)
     VALUES (?, ?, '1', '{}', ?, 'admin', ?)`,
    [p.id, version, JSON.stringify(iso ? { expirationDate: iso } : {}), at],
  );
const iso = (at: number) => new Date(at).toISOString();
const only = (p: PassRef) => spansOfPass(kit.env.DB, p.orgId, p.id);

describe('span floor and reopen', () => {
  it('a past expiry ends the open span at the version time, not before', async () => {
    const pass = await kit.pass();
    await ev(pass, 'wallet.saved', T0, { provider: 'google' });
    await setExpiry(pass, 90, iso(T0 - 5 * DAY), T0 + 3 * DAY);
    expect((await only(pass))[0]?.expiresAt).toBe(T0 + 3 * DAY);
    kit.clock.set(T0 + 4 * DAY);
    await dailyCloseSpans(kit.ctx);
    expect((await only(pass))[0]).toMatchObject({ liveTo: T0 + 3 * DAY, endReason: 'expiry' });
  });

  it('expire, close, revert: a new span opens at the revert', async () => {
    const pass = await kit.pass();
    await ev(pass, 'device.registered', T0);
    await setExpiry(pass, 90, iso(T0 - DAY), T0 + 2 * DAY);
    kit.clock.set(T0 + 3 * DAY);
    await dailyCloseSpans(kit.ctx);
    await setExpiry(pass, 91, null, T0 + 5 * DAY);
    const spans = await only(pass);
    expect(spans).toHaveLength(2);
    expect(spans[0]).toMatchObject({ liveTo: T0 + 2 * DAY, endReason: 'expiry' });
    expect(spans[1]).toMatchObject({
      platform: 'apple',
      liveFrom: T0 + 5 * DAY,
      lastUsedAt: T0 + 5 * DAY,
      liveTo: null,
      expiresAt: null,
    });
  });

  it('a natural expiry followed by a renewal reopens', async () => {
    const pass = await kit.pass();
    await ev(pass, 'wallet.saved', T0, { provider: 'samsung' });
    await setExpiry(pass, 90, iso(T0 + 10 * DAY));
    kit.clock.set(T0 + 11 * DAY);
    await dailyCloseSpans(kit.ctx);
    await setExpiry(pass, 91, iso(T0 + 400 * DAY), T0 + 12 * DAY);
    const spans = await only(pass);
    expect(spans).toHaveLength(2);
    expect(spans[1]).toMatchObject({
      platform: 'samsung',
      liveFrom: T0 + 12 * DAY,
      liveTo: null,
      expiresAt: T0 + 400 * DAY,
    });
  });

  it('a version that is still expired does not reopen', async () => {
    const pass = await kit.pass();
    await ev(pass, 'device.registered', T0);
    await setExpiry(pass, 90, iso(T0 + DAY));
    kit.clock.set(T0 + 2 * DAY);
    await dailyCloseSpans(kit.ctx);
    await setExpiry(pass, 91, iso(T0 + 2 * DAY), T0 + 3 * DAY);
    expect(await only(pass)).toHaveLength(1);
  });

  it('idle, void and removal endings are not reopened', async () => {
    const idle = await kit.pass();
    await ev(idle, 'device.registered', T0);
    await closeEndedSpans(kit.env.DB, T0 + SPAN_IDLE_MS, 1000);
    const voided = await kit.pass();
    await ev(voided, 'device.registered', T0);
    await voidIt(voided, T0 + DAY);
    const removed = await kit.pass();
    await ev(removed, 'device.registered', T0);
    await sql('UPDATE passes SET removed_at = ? WHERE id = ?', [T0 + DAY, removed.id]);
    for (const p of [idle, voided, removed]) {
      await setExpiry(p, 90, null, T0 + 100 * DAY);
      const spans = await only(p);
      expect(spans).toHaveLength(1);
      expect(spans[0]?.liveTo).not.toBeNull();
    }
  });

  it('an expiry-ended span of a voided pass is not reopened', async () => {
    const pass = await kit.pass();
    await ev(pass, 'device.registered', T0);
    await setExpiry(pass, 90, iso(T0 + DAY));
    kit.clock.set(T0 + 2 * DAY);
    await dailyCloseSpans(kit.ctx);
    await voidIt(pass, T0 + 3 * DAY);
    await setExpiry(pass, 91, null, T0 + 4 * DAY);
    expect(await only(pass)).toHaveLength(1);
  });

  it('ignores Test passes', async () => {
    const test = await kit.pass({ mode: 'test' });
    await setExpiry(test, 90, null, T0);
    expect(await only(test)).toEqual([]);
  });
});
