import { expect } from 'vitest';
import type { ScanManifest } from '../../../passkit/types.ts';
import { createApp } from '../../app.ts';
import { admissionTotals } from './repo-admission-units.ts';
import { key, ORIGIN, setupScanKit } from './test-kit.ts';

export async function occurrence(
  places: number,
  arrivals: number,
  staffed = false,
  reentry = true,
  scan: ScanManifest = {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  },
) {
  const kit = await setupScanKit();
  const db = kit.env.DB;
  const templateId = await kit.scanTemplate('Unit ticket', scan);
  const app = createApp({ stores: kit.fake.stores, clock: kit.clock });
  const create = (mode: 'test' | 'live') =>
    app.request(
      `${ORIGIN}/api/v1/scan-events`,
      {
        method: 'POST',
        headers: { ...kit.fake.admin({ mode }), 'content-type': 'application/json' },
        body: JSON.stringify({
          orgId: kit.org.id,
          name: 'Session',
          templateIds: [templateId],
          opensAt: kit.clock.now() - 1000,
          closesAt: kit.clock.now() + 3600000,
          timeZone: 'UTC',
          capacity: places,
          hardLimit: true,
          reentry,
          unitAdmission: { arrivals },
        }),
      },
      kit.env,
    );
  expect((await create('live')).status).toBe(403);
  const response = await create('test');
  expect(response.status).toBe(201);
  const event = await response.json<{ id: string }>();
  expect(event).toMatchObject({ reentry, capacity: places, unitAdmission: { arrivals } });
  const entry = await kit.scanner({
    mode: 'test',
    eventId: event.id,
    settings: { direction: 'in', ...(staffed ? { staffSignIn: true } : {}) },
  });
  const exit = await kit.scanner({
    mode: 'test',
    eventId: event.id,
    settings: { direction: 'out' },
  });
  const pass = () => kit.scanPass(templateId, {}, { mode: 'test' });
  const act = async (id: string, out = false, operation = key()) => {
    const res = await kit.post((out ? exit : entry).headers, '/actions', {
      idempotencyKey: operation,
      input: { passId: id, method: 'manual' },
      clientTs: kit.clock.now(),
      actionId: 'check_in',
    });
    expect(res.status).toBe(200);
    return res.json();
  };
  const totals = () => admissionTotals(db, kit.org.id, event.id);
  return { kit, db, event, pass, act, totals, entry, templateId };
}
