import { describe, expect, it } from 'vitest';
import type { AccessManifest, AccessPlan } from '../types.ts';
import { resolvePaper } from './paper.ts';
import { blueprintPass, SCAN_CODE } from './paper-blueprint-fixtures.ts';
import { paperContent } from './paper-content-static.ts';
import { planOf, scheduleOf } from './paper-schedule.ts';

const plan = (over: Partial<AccessPlan>): AccessPlan => ({
  id: 'day',
  label: 'Day',
  kind: 'timed',
  zones: [{ zone: '*' }],
  ...over,
});
const on = (week: boolean[][] | undefined, d: number) =>
  (week?.[d] ?? []).flatMap((v, h) => (v ? [h] : []));

describe('schedule from an access plan', () => {
  it('opens every hour for an always plan, and a guest plan with no hours', () => {
    for (const p of [plan({ kind: 'always' }), plan({ kind: 'guest' })]) {
      const week = scheduleOf(p);
      expect(week).toHaveLength(7);
      expect(week?.every((d) => d.length === 24 && d.every(Boolean))).toBe(true);
    }
  });

  it('marks the hours a timed plan covers, Monday first', () => {
    const week = scheduleOf(
      plan({ hours: { mon: ['09:00-12:30'], sat: ['10:00-11:00', '14:00-15:00'] } }),
    );
    expect(on(week, 0)).toEqual([9, 10, 11, 12]);
    expect(on(week, 5)).toEqual([10, 14]);
    expect(on(week, 1)).toEqual([]);
  });

  it('carries a span past midnight into the next day, Sunday into Monday', () => {
    const week = scheduleOf(plan({ hours: { fri: ['22:00-02:00'], sun: ['23:00-01:00'] } }));
    expect(on(week, 4)).toEqual([22, 23]);
    expect(on(week, 5)).toEqual([0, 1]);
    expect(on(week, 6)).toEqual([23]);
    expect(on(week, 0)).toEqual([0]);
  });

  it('narrows the plan by the hours on its zone grants', () => {
    const narrow = scheduleOf(
      plan({ kind: 'always', zones: [{ zone: '*', hours: { mon: ['06:00-22:00'] } }] }),
    );
    expect(on(narrow, 0)).toEqual(Array.from({ length: 16 }, (_, i) => i + 6));
    expect(on(narrow, 1)).toEqual([]);
    const timed = scheduleOf(
      plan({
        hours: { mon: ['09:00-17:00'] },
        zones: [
          { zone: 'a', hours: { mon: ['08:00-10:00'] } },
          { zone: 'b', hours: { mon: ['15:00-20:00'] } },
        ],
      }),
    );
    expect(on(timed, 0)).toEqual([9, 15, 16]);
    // One grant with no hours leaves the plan's hours whole.
    const free = scheduleOf(
      plan({
        hours: { mon: ['09:00-11:00'] },
        zones: [{ zone: 'a', hours: { mon: ['10:00-11:00'] } }, { zone: 'b' }],
      }),
    );
    expect(on(free, 0)).toEqual([9, 10]);
  });

  it('has no schedule for a timed plan without hours, or no plan', () => {
    expect(scheduleOf(plan({}))).toBeUndefined();
    expect(scheduleOf(undefined)).toBeUndefined();
  });

  it('picks the plan the pass holds', () => {
    const access: AccessManifest = {
      input: { plan: 'tier' },
      plans: [plan({ id: 'day' }), plan({ id: 'full', kind: 'always' })],
    };
    expect(planOf(access, { tier: 'full' })?.id).toBe('full');
    expect(planOf(access, { tier: 'none' })).toBeUndefined();
    expect(planOf(undefined, { tier: 'full' })).toBeUndefined();
  });
});

describe('paperContent schedule', () => {
  it('carries the week of the pass plan, and nothing without access', async () => {
    const { passJson, manifest, personalization } = await blueprintPass('starter-event-ticket', {});
    const args = {
      passJson,
      design: resolvePaper({ schema: 1, size: 'a4', barcode: 'qr' }),
      holderName: 'Alex',
      scanCode: SCAN_CODE,
      images: [],
    };
    expect(paperContent({ ...args, manifest, personalization }).schedule).toBeUndefined();
    const access: AccessManifest = {
      input: { plan: 'tier' },
      plans: [plan({ hours: { tue: ['08:00-10:00'] } })],
    };
    const timed = paperContent({
      ...args,
      manifest: { ...manifest, scan: { actions: manifest.scan?.actions ?? [], access } },
      personalization: { ...personalization, tier: 'day' },
    });
    expect(on(timed.schedule, 1)).toEqual([8, 9]);
  });
});
