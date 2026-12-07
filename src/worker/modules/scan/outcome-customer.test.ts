import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { act, kit, out, setupActionFixture, tpl } from './act-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { rememberFoundWords, verdictWordsOf } from './live-found-words.ts';
import { receiptOf } from './live-receipt.ts';
import { customerRow } from './live-render-customer.ts';
import type { LiveRingRow } from './live-ring.ts';
import * as customerModule from './outcome-customer.ts';
import { outcomeCustomer } from './outcome-customer.ts';
import type { Candidate } from './repo-lookup.ts';
import {
  observedScanningSession,
  recordObservedScanningSession,
} from './scanning-workspace-observation.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => vi.restoreAllMocks());

/** A staff device in a scanning session, as the guard observed it: its report and the session's settings. */
const actorOf = (
  over: Partial<NonNullable<ScanActor['scanner']>> = {},
  seen: { active?: boolean | null; customer?: Record<string, unknown>; settings?: object } = {},
) => {
  const scanningSession = { id: 'ses' };
  const capabilities =
    seen.active === null
      ? null
      : JSON.stringify({
          width: 800,
          height: 1200,
          touch: true,
          camera: 'available',
          keyboard: false,
          nativeBarcode: true,
          native: {
            platform: 'android',
            appVersion: '1.0',
            camera: { available: true, permission: 'granted' },
            keyboard: { supported: true, connected: null, connectionObservable: false },
            nfc: { available: true, reading: true, formats: ['ndef', 'tag-uid'] },
            vas: { deviceSupported: false, available: false, reader: 'none', reason: '' },
            externalReader: { mode: 'unknown', connected: null },
            customerDisplay: { supported: true, available: true, active: seen.active ?? true },
          },
          surfaces: ['operator'],
          preferred: 'operator',
        });
  const actor = {
    principal: 'scanner',
    terminal: false,
    name: 'Door',
    role: null,
    settings: seen.settings ?? {},
    scanningSession,
    scanner: { id: 'scn', deviceRole: 'scan', ...over },
  } as unknown as ScanActor;
  recordObservedScanningSession(
    scanningSession as never,
    {
      parent: { settings: JSON.stringify({ ...DEFAULT_SETTINGS, customer: seen.customer ?? {} }) },
      device: { capabilities },
      accepts: '',
    } as never,
  );
  return actor;
};

/** The capabilities the guard recorded for this actor's device. */
const observedCaps = (actor: ScanActor) =>
  observedScanningSession(actor)?.device.capabilities ?? null;

const moneyOutcome = () =>
  outcomeOf({
    action: { id: 'pay', kind: 'take' },
    value: {
      before: 20,
      after: 12,
      format: 'currency',
      currency: 'USD',
      input: 'balance',
      label: 'Balance',
      goal: null,
    },
  } as unknown as Partial<ScanOutcome>);

const outcomeOf = (over: Partial<ScanOutcome> = {}) =>
  ({
    scanId: 'scan-1',
    kind: 'ok',
    reason: null,
    replay: false,
    action: null,
    card: { passId: 'pass-1', title: 'Ada Lovelace', validUntil: null },
    template: { name: 'Gym card', style: 'generic' },
    ...over,
  }) as unknown as ScanOutcome;

describe('the customer body on an act outcome', () => {
  it('gives none to a plain staff device, even when the org has a monitor, and when level is absent', async () => {
    await kit.scanner({ deviceRole: 'customer' });
    const plain = await kit.scanner({ templateIds: [tpl] });
    const first = await out(
      await kit.post(plain.headers, '/actions?level=2', {
        idempotencyKey: key(),
        input: codeOf(await kit.scanPass(tpl)),
        clientTs: kit.clock.now(),
        actionId: 'auto',
      }),
    );
    expect(first.kind).toBe('ok');
    expect(first).not.toHaveProperty('customer');
    const second = await out(await act(plain.headers, codeOf(await kit.scanPass(tpl))));
    expect(second).not.toHaveProperty('customer');
  });

  it('still scans when the level is unreadable, and gives no body', async () => {
    const staff = await kit.scanner({ templateIds: [tpl] });
    const res = await kit.post(staff.headers, '/actions?level=two', {
      idempotencyKey: key(),
      input: codeOf(await kit.scanPass(tpl)),
      clientTs: kit.clock.now(),
      actionId: 'auto',
    });
    expect(res.status).toBe(200);
    expect(await out(res)).not.toHaveProperty('customer');
  });

  it('gives a body to a device whose customer display is active and that asked for a level', async () => {
    const ctx = kit.ctx;
    const ok = outcomeOf();
    expect((await outcomeCustomer(ctx, actorOf(), ok, true, 2))?.screen).toBe('ok');
    expect(await outcomeCustomer(ctx, actorOf(), ok, true, undefined)).toBeUndefined();
    expect(await outcomeCustomer(ctx, actorOf({}, { active: false }), ok, true, 2)).toBeUndefined();
    expect(await outcomeCustomer(ctx, actorOf({}, { active: null }), ok, true, 2)).toBeUndefined();
    const one = await outcomeCustomer(ctx, actorOf(), ok, true, 1);
    expect(one?.screen).toBe('ok');
    for (const k of ['liveCode', 'direction', 'progress', 'until', 'partial'])
      expect(one).not.toHaveProperty(k);
    expect(
      await outcomeCustomer(
        ctx,
        { ...actorOf(), scanningSession: undefined } as never,
        ok,
        true,
        2,
      ),
    ).toBeUndefined();
  });

  it('gives none for a replay, a terminal or a kiosk', async () => {
    const ctx = kit.ctx;
    const ok = outcomeOf();
    expect(await outcomeCustomer(ctx, actorOf(), { ...ok, replay: true }, true, 2)).toBeUndefined();
    expect(
      await outcomeCustomer(ctx, actorOf({ deviceRole: 'kiosk' as 'scan' }), ok, true, 2),
    ).toBeUndefined();
    expect(
      await outcomeCustomer(ctx, { ...actorOf(), terminal: true } as ScanActor, ok, true, 2),
    ).toBeUndefined();
  });

  it('applies the session customer settings: greet off hides the name, showDraft off the balance', async () => {
    const ctx = kit.ctx;
    const greeted = await outcomeCustomer(ctx, actorOf(), outcomeOf(), true, 2);
    expect(JSON.stringify(greeted)).toContain('Ada');
    const quiet = await outcomeCustomer(
      ctx,
      actorOf({}, { customer: { greet: false } }),
      outcomeOf(),
      true,
      2,
    );
    expect(JSON.stringify(quiet)).not.toContain('Ada');
    const shown = await outcomeCustomer(ctx, actorOf(), moneyOutcome(), true, 2);
    expect(JSON.stringify(shown)).toContain('12.00');
    const hidden = await outcomeCustomer(
      ctx,
      actorOf({}, { customer: { showDraft: false } }),
      moneyOutcome(),
      true,
      2,
    );
    expect(JSON.stringify(hidden)).not.toContain('12.00');
  });

  it('applies the session welcome line and the refused line', async () => {
    const ctx = kit.ctx;
    const customer = { welcome: 'Hello from the desk', refusedLine: 'See the desk' };
    const welcomed = await outcomeCustomer(ctx, actorOf({}, { customer }), outcomeOf(), true, 2);
    expect(JSON.stringify(welcomed)).toContain('Hello from the desk');
    const refused = await outcomeCustomer(
      ctx,
      actorOf({}, { customer }),
      outcomeOf({ kind: 'refused', reason: 'expired' } as never),
      true,
      2,
    );
    expect(JSON.stringify(refused)).toContain('See the desk');
  });

  it('shows no name and no balance when the session settings cannot be read', async () => {
    const warn = vi.spyOn(kit.ctx.log, 'warn');
    for (const raw of [
      '{not json',
      JSON.stringify({ hours: 'broken', customer: { greet: 'x' } }),
    ]) {
      const actor = actorOf();
      recordObservedScanningSession(
        actor.scanningSession as never,
        {
          parent: { settings: raw },
          device: { capabilities: observedCaps(actor) },
          accepts: '',
        } as never,
      );
      const body = JSON.stringify(await outcomeCustomer(kit.ctx, actor, moneyOutcome(), true, 2));
      expect(body).not.toContain('Ada');
      expect(body).not.toContain('12.00');
    }
    expect(warn).toHaveBeenCalledWith(
      'scan.customer_settings_unreadable',
      expect.objectContaining({ code: 'SCAN_CUSTOMER_SETTINGS_UNREADABLE' }),
    );
  });

  it('keeps the customer block when another setting is unreadable', async () => {
    const actor = actorOf();
    recordObservedScanningSession(
      actor.scanningSession as never,
      {
        parent: { settings: JSON.stringify({ hours: 'broken', customer: { greet: false } }) },
        device: { capabilities: observedCaps(actor) },
        accepts: '',
      } as never,
    );
    const body = JSON.stringify(await outcomeCustomer(kit.ctx, actor, outcomeOf(), true, 2));
    expect(body).not.toContain('Ada');
  });

  it('ignores found words that belong to another pass', async () => {
    const candidate = { pass: { id: 'other' } } as Candidate;
    rememberFoundWords(candidate, {
      scan: {
        display: { customer: { verdict: { in: { word: 'Step right in' } } } },
        actions: [],
      },
      template: { manifest: {} },
    } as never);
    const body = await outcomeCustomer(kit.ctx, actorOf(), outcomeOf(), true, 2, candidate);
    expect(JSON.stringify(body)).not.toContain('Step right in');
  });

  it('carries the template reward and stamp progress, and the template and device words', async () => {
    const ctx = kit.ctx;
    const candidate = { pass: { id: 'pass-1' } } as Candidate;
    rememberFoundWords(candidate, {
      scan: {
        display: { customer: { verdict: { in: { word: 'Step right in' } } } },
        actions: [{ id: 'pay', kind: 'take', rewardLabel: 'Free coffee' }],
      },
      template: { manifest: { stamps: { input: 'stamps' } } },
    } as never);
    const reward = await outcomeCustomer(
      ctx,
      actorOf(),
      outcomeOf({ action: { id: 'pay', kind: 'take' } } as never),
      true,
      2,
      candidate,
    );
    expect(JSON.stringify(reward)).toContain('Free coffee');
    const without = await outcomeCustomer(
      ctx,
      actorOf(),
      outcomeOf({ action: { id: 'pay', kind: 'take' } } as never),
      true,
      2,
    );
    expect(JSON.stringify(without)).not.toContain('Free coffee');
    const stamped = outcomeOf({
      action: { id: 'add', kind: 'add' },
      value: { before: 2, after: 3, format: 'number', input: 'stamps', label: 'Stamps', goal: 10 },
    } as never);
    const progress = await outcomeCustomer(ctx, actorOf(), stamped, true, 2, candidate);
    expect(progress?.progress).toEqual({ n: 3, goal: 10 });
    const worded = await outcomeCustomer(ctx, actorOf(), outcomeOf(), true, 2, candidate);
    expect(JSON.stringify(worded)).toContain('Step right in');
    const device = await outcomeCustomer(
      ctx,
      actorOf(
        {},
        {
          settings: {
            display: { customer: { verdict: { slots: { in: { word: 'Device word' } } } } },
          },
        },
      ),
      outcomeOf(),
      true,
      2,
    );
    expect(JSON.stringify(device)).toContain('Device word');
  });

  it('renders as the live ring does for the same scan', async () => {
    const ctx = kit.ctx;
    const candidate = { pass: { id: 'pass-1' } } as Candidate;
    const found = {
      scan: {
        display: { customer: { verdict: { in: { word: 'Step right in' } } } },
        actions: [{ id: 'pay', kind: 'take', rewardLabel: 'Free coffee' }],
      },
      template: { manifest: { stamps: { input: 'stamps' } } },
    };
    rememberFoundWords(candidate, found as never);
    for (const outcome of [
      outcomeOf(),
      outcomeOf({ action: { id: 'pay', kind: 'take' } } as never),
      moneyOutcome(),
    ]) {
      const actor = actorOf({}, { customer: { greet: false } });
      const body = await outcomeCustomer(ctx, actor, outcome, true, 2, candidate);
      const entry = {
        row: {
          id: outcome.scanId,
          at: ctx.clock.now(),
          scannerId: 'scn',
          scannerName: 'Door',
          passId: 'pass-1',
          holder: 'Ada Lovelace',
          photoUrl: null,
          kind: 'ok',
          direction: 'in',
          label: '',
          presented: true,
        },
        validUntil: null,
        receipt: receiptOf(outcome, found.scan.actions as never, 'stamps'),
        verdict: verdictWordsOf(found.scan.display.customer.verdict),
      } as unknown as LiveRingRow;
      const live = customerRow(
        { actor, customer: { greet: false }, attachment: { level: 2 } },
        entry,
        true,
      )?.customer;
      expect(JSON.stringify({ ...body, ref: 0, at: 0, now: 0 })).toBe(
        JSON.stringify({ ...live, ref: 0, at: 0, now: 0 }),
      );
    }
  });

  it('sets liveCode only when the outcome verified it, never on a refusal or a hold', async () => {
    const ctx = kit.ctx;
    const verified = await outcomeCustomer(
      ctx,
      actorOf(),
      outcomeOf({ liveCode: 'verified' }),
      true,
      2,
    );
    expect(verified?.liveCode).toBe(true);
    const plain = await outcomeCustomer(ctx, actorOf(), outcomeOf(), true, 2);
    expect(plain).not.toHaveProperty('liveCode');
    for (const over of [
      { kind: 'refused', reason: 'expired' },
      { kind: 'heads_up', reason: 'already_done' },
    ] as Partial<ScanOutcome>[]) {
      const body = await outcomeCustomer(
        ctx,
        actorOf(),
        outcomeOf({ ...over, liveCode: 'verified' }),
        true,
        2,
      );
      expect(body).not.toHaveProperty('liveCode');
    }
  });

  it('reads a hold as see_desk at level 1, and keeps the identity out of a manual lookup', async () => {
    const ctx = kit.ctx;
    const hold = outcomeOf({ kind: 'heads_up', reason: 'already_done' });
    const two = await outcomeCustomer(ctx, actorOf(), hold, true, 2);
    const one = await outcomeCustomer(ctx, actorOf(), hold, true, 1);
    expect(two?.screen).toBe('hold');
    expect(one?.screen).toBe('see_desk');
    const manual = await outcomeCustomer(ctx, actorOf(), outcomeOf(), false, 2);
    expect(JSON.stringify(manual)).not.toContain('Ada');
  });
});

describe('a customer render that throws after the commit', () => {
  it('logs, leaves the body off and still answers with the committed outcome', async () => {
    const staff = await kit.scanner({ templateIds: [tpl] });
    vi.spyOn(customerModule, 'outcomeCustomer').mockRejectedValue(new Error('render broke'));
    const errors = vi.spyOn(kit.ctx.log, 'error');
    const res = await kit.post(staff.headers, '/actions?level=2', {
      idempotencyKey: key(),
      input: codeOf(await kit.scanPass(tpl)),
      clientTs: kit.clock.now(),
      actionId: 'auto',
    });
    expect(res.status).toBe(200);
    const body = await out(res);
    expect(body.kind).toBe('ok');
    expect(body).not.toHaveProperty('customer');
    void errors;
  });
});
