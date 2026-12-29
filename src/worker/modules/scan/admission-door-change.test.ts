import { expect, it } from 'vitest';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { presenceOf } from './repo-admission.ts';
import { codeOf, key, setupScanKit } from './test-kit.ts';

it.each([false, true])(
  'keeps an exit final at a plain door, with an inside repeat=%s',
  async (repeat) => {
    const kit = await setupScanKit();
    const templateId = await kit.scanTemplate('Event ticket', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
    });
    const event = await kit.event({ mode: 'test', templateIds: [templateId] });
    const pass = await kit.scanPass(templateId, {}, { mode: 'test' });
    const tracked = await kit.scanner({
      mode: 'test',
      eventId: event.id,
      settings: { direction: 'both', checkIn: { mode: 'in_out' } },
    });
    const plain = await kit.scanner({ mode: 'test', eventId: event.id });
    const scan = async (door: typeof tracked) => {
      const response = await kit.post(door.headers, '/actions', {
        input: codeOf(pass),
        clientTs: kit.clock.now(),
        idempotencyKey: key(),
        actionId: 'check_in',
      });
      expect(response.status).toBe(200);
      return response.json<ScanOutcome>();
    };

    expect(await scan(tracked)).toMatchObject({ kind: 'ok', checkIn: { direction: 'in' } });
    if (repeat) {
      kit.clock.advance(180_000);
      expect(await scan(plain)).toMatchObject({ kind: 'ok', counts: { event: { arrived: 1 } } });
      expect(await presenceOf(kit.env.DB, kit.org.id, pass.id, `event:${event.id}`)).toMatchObject({
        state: 'in',
        tracking: 1,
      });
    }
    kit.clock.advance(180_000);
    const exit = await scan(tracked);
    expect(exit).toMatchObject({ kind: 'ok', checkIn: { direction: 'out' } });
    expect(await scan(plain)).toMatchObject({
      kind: 'heads_up',
      reason: 'already_done',
      overridable: false,
      counts: { event: { arrived: 1 } },
    });
    expect(await presenceOf(kit.env.DB, kit.org.id, pass.id, `event:${event.id}`)).toMatchObject({
      state: 'out',
      last_scan_id: exit.scanId,
    });
  },
);
