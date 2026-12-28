import { describe, expect, it } from 'vitest';
import {
  applyStored,
  BASELINE_INPUT,
  type DeriveInput,
  deriveAll,
  deriveField,
  proposeType,
  resolveStored,
  SCAN_DERIVE,
} from './scan-derive.ts';
import { FIELD_KEYS, fieldClass } from './scan-field-orders.ts';

const make = (over: {
  plan?: Partial<DeriveInput['plan']>;
  device?: Partial<DeriveInput['device']>;
  door?: Partial<DeriveInput['door']>;
  orgForcesSignIn?: boolean;
}): DeriveInput => ({
  ...BASELINE_INPUT,
  plan: { ...BASELINE_INPUT.plan, ...over.plan },
  device: { ...BASELINE_INPUT.device, ...over.device },
  door: { ...BASELINE_INPUT.door, ...over.door },
  orgForcesSignIn: over.orgForcesSignIn ?? false,
});
const fullPlan = { desk: true, approvals: true, staff: true, nfcTags: true };

describe('derive table', () => {
  it('has a row for every registered field', () => {
    expect(Object.keys(SCAN_DERIVE).sort()).toEqual([...FIELD_KEYS].sort());
  });

  it('exercises every field class', () => {
    const classes = new Set(FIELD_KEYS.map(fieldClass));
    expect(classes).toEqual(new Set(['capability', 'preference', 'exposure', 'security']));
  });
});

describe('golden cases', () => {
  it('a gym door with no event admits by pass type and is open always', () => {
    const d = deriveAll(make({ plan: fullPlan, door: { templates: 2 } }));
    expect(d.acceptAllTemplates.because).toBe('admits.templates');
    expect(d.validity.because).toBe('hours.always');
    expect(d.hardLimit.because).toBe('areas.none');
  });

  it('an event door follows the event', () => {
    const d = deriveAll(make({ door: { event: true, capacity: true } }));
    expect(d.acceptAllTemplates.because).toBe('admits.event');
    expect(d.validity.because).toBe('hours.event');
    expect(d.hardLimit.because).toBe('areas.capacity');
  });

  it('org hours give the hours', () => {
    expect(deriveField('validity', make({ door: { orgHours: true } })).because).toBe('hours.org');
  });

  it('a plan without operator or desk never proposes Operator', () => {
    const wide = { camera: false, width: 1024 };
    expect(proposeType({ plan: { ...fullPlan, desk: false }, device: wide }).type).toBe('scanner');
    expect(proposeType({ plan: fullPlan, device: wide })).toEqual({
      type: 'operator',
      because: 'type.proposed_operator',
    });
  });

  it('a camera on a narrow screen is a Scanner; a guest code gives a guest screen', () => {
    expect(proposeType({ plan: fullPlan, device: { camera: true, width: 390 } }).type).toBe(
      'scanner',
    );
    expect(proposeType({ plan: fullPlan, device: { camera: true, width: 390 } }, 'kiosk')).toEqual({
      type: 'kiosk',
      because: 'type.proposed_guest',
    });
  });

  it('a phone with no NFC reads nothing and cannot write tags', () => {
    const d = deriveAll(
      make({
        plan: fullPlan,
        device: { kind: 'scanner', camera: true, nfc: false, barcode: false },
      }),
    );
    expect(d.reader).toMatchObject({ value: 'none', because: 'device.missing', available: false });
    expect(d.tags).toMatchObject({ because: 'device.missing', available: false });
    expect(d.camera).toMatchObject({ value: 'on', because: 'device.reported' });
  });

  it('a phone with NFC reads NFC', () => {
    const d = deriveField('reader', make({ device: { nfc: true } }));
    expect(d).toMatchObject({ value: 'nfc', available: true });
  });

  it('a tablet with an external reader uses it', () => {
    const nfc = deriveField(
      'reader',
      make({ device: { kind: 'operator', nfc: false, externalReader: 'nfc' } }),
    );
    expect(nfc).toMatchObject({ value: 'nfc', because: 'device.reported', available: true });
    const bar = deriveField('reader', make({ device: { externalReader: 'barcode' } }));
    expect(bar.value).toBe('barcode');
  });

  it('a bound manager has no staff sign-in', () => {
    const d = deriveField(
      'staffSignIn',
      make({ plan: fullPlan, door: { boundManager: true, staffWithPins: 3 } }),
    );
    expect(d).toMatchObject({ value: false, because: 'staff.bound_manager' });
  });

  it('a plan that allows staff but has none derives off', () => {
    expect(deriveField('staffSignIn', make({ plan: fullPlan }))).toMatchObject({
      value: false,
      because: 'staff.none',
    });
  });

  it('a plan without staff means no sign-in', () => {
    expect(deriveField('staffSignIn', BASELINE_INPUT)).toMatchObject({
      value: false,
      because: 'plan.missing',
    });
  });

  it('staff with PINs turn sign-in on; the org can force it', () => {
    expect(
      deriveField('staffSignIn', make({ plan: fullPlan, door: { staffWithPins: 2 } })),
    ).toMatchObject({ value: true, because: 'staff.pins' });
    expect(deriveField('staffSignIn', make({ orgForcesSignIn: true }))).toMatchObject({
      value: true,
      because: 'org.forced',
    });
  });

  it('staff with PINs on a plan without staff stay off', () => {
    expect(deriveField('staffSignIn', make({ door: { staffWithPins: 2 } }))).toMatchObject({
      value: false,
      because: 'plan.missing',
    });
  });

  it('a forced sign-in holds on a bound-manager device', () => {
    const d = make({ orgForcesSignIn: true, door: { boundManager: true } });
    expect(deriveField('staffSignIn', d)).toMatchObject({ value: true, because: 'org.forced' });
  });

  it('no managers: help falls back to admins', () => {
    const none = deriveField('help', make({ plan: fullPlan }));
    expect(none).toMatchObject({ value: true, because: 'help.admins' });
    const some = deriveField('help', make({ plan: fullPlan, door: { managers: 2 } }));
    expect(some.because).toBe('help.managers');
  });

  it('approvals name who approves and agree with the code', () => {
    const none = deriveField('approvals', make({ plan: fullPlan }));
    expect(none).toMatchObject({ value: 'managers', because: 'approvals.admins' });
    const some = deriveField('approvals', make({ plan: fullPlan, door: { managers: 2 } }));
    expect(some).toMatchObject({ value: 'managers', because: 'approvals.managers' });
  });

  it('nfc follows the device, typed is on, greenlight follows the plan', () => {
    expect(deriveField('nfc', make({ device: { nfc: true } }))).toMatchObject({
      value: 'on',
      available: true,
    });
    expect(deriveField('nfc', make({ device: { nfc: false } }))).toMatchObject({
      value: 'off',
      because: 'device.missing',
      available: false,
    });
    expect(deriveField('nfc', BASELINE_INPUT)).toMatchObject({ because: 'device.unknown' });
    expect(deriveField('typed', BASELINE_INPUT).value).toBe('on');
    expect(deriveField('greenlight', make({ plan: fullPlan }))).toMatchObject({
      value: true,
      because: 'plan.included',
    });
    expect(deriveField('greenlight', BASELINE_INPUT)).toMatchObject({
      value: false,
      available: false,
    });
    // Greenlight reads `scanning.approvals`: the two never diverge.
    expect(
      deriveField('greenlight', make({ plan: { ...fullPlan, approvals: false } })),
    ).toMatchObject({ value: false, because: 'plan.missing' });
  });

  it('a plan without approvals derives none', () => {
    expect(deriveField('approvals', BASELINE_INPUT)).toMatchObject({
      value: undefined,
      because: 'plan.missing',
      available: false,
    });
  });

  it('guest kinds hide the photo, staff kinds show it', () => {
    expect(deriveField('photo', make({ device: { kind: 'customer' } }))).toMatchObject({
      value: false,
      because: 'type.guest',
    });
    expect(deriveField('photo', make({ device: { kind: 'operator' } }))).toMatchObject({
      value: true,
      because: 'type.staff',
    });
  });

  it('the starting point sets let-in-again', () => {
    expect(deriveField('letInAgain', make({ door: { recipeLetInAgain: 'never' } }))).toMatchObject({
      value: 'never',
      because: 'session.recipe',
    });
  });
});

describe('turn off only', () => {
  const missing = deriveField('reader', make({ device: { nfc: false, barcode: false } }));
  const there = deriveField('reader', make({ device: { nfc: true } }));

  it('never adds what the hardware lacks', () => {
    expect(applyStored('reader', missing, 'nfc')).toBe('none');
  });

  it('lets a stored off remove what is there', () => {
    expect(applyStored('reader', there, 'none')).toBe('none');
  });

  it('does not let a stored value change a derived capability to another', () => {
    expect(applyStored('reader', there, 'barcode')).toBe('nfc');
  });

  it('keeps a stored reader the hardware has', () => {
    const both = deriveField('reader', make({ device: { nfc: true, barcode: true } }));
    expect(both.value).toBe('barcode');
    expect(applyStored('reader', both, 'nfc')).toBe('nfc');
  });

  it('keeps a stored reader while the device has not reported', () => {
    const unknown = deriveField('reader', BASELINE_INPUT);
    expect(unknown).toMatchObject({ value: 'none', because: 'device.unknown', available: true });
    expect(applyStored('reader', unknown, 'nfc')).toBe('nfc');
  });

  it('keeps a stored null', () => {
    const d = deriveField('dailyAmount', BASELINE_INPUT);
    expect(applyStored('dailyAmount', { ...d, value: 5 }, null)).toBeNull();
  });

  it('leaves other classes to the resolver', () => {
    const d = deriveField('flow', BASELINE_INPUT);
    expect(applyStored('flow', d, 'choose')).toBe('choose');
    expect(applyStored('flow', d, undefined)).toBe('auto');
  });
});

describe('derived against stored on security fields', () => {
  const lv = (level: string, value: unknown) => ({ level, value });
  const off = deriveField('offline', BASELINE_INPUT);

  it('takes the derived value only when every level is unset', () => {
    expect(resolveStored('offline', off, [lv('org', undefined)])).toBe(false);
    expect(resolveStored('offline', off, [lv('org', true), lv('session', undefined)])).toBe(true);
  });

  it('takes the strictest stored value', () => {
    expect(
      resolveStored('letInAgain', deriveField('letInAgain', BASELINE_INPUT), [
        lv('org', 'never'),
        lv('session', 'anyone'),
      ]),
    ).toBe('never');
  });

  it('intersects lists', () => {
    expect(
      resolveStored('tagTypes', deriveField('tagTypes', BASELINE_INPUT), [
        lv('org', ['a', 'b']),
        lv('session', ['b', 'c']),
      ]),
    ).toEqual(['b']);
  });

  it('takes the shortest record age', () => {
    expect(
      resolveStored('tagRecordAge', deriveField('tagRecordAge', BASELINE_INPUT), [
        lv('org', 120),
        lv('session', 30),
      ]),
    ).toBe(30);
  });

  it('lets any level tighten sign-in and only the org loosen it', () => {
    const pins = deriveField('staffSignIn', make({ plan: fullPlan, door: { staffWithPins: 2 } }));
    const none = deriveField('staffSignIn', BASELINE_INPUT);
    expect(resolveStored('staffSignIn', pins, [lv('session', false)])).toBe(true);
    expect(resolveStored('staffSignIn', pins, [lv('device', false)])).toBe(true);
    expect(resolveStored('staffSignIn', pins, [lv('org', false)])).toBe(false);
    expect(resolveStored('staffSignIn', pins, [lv('org', false), lv('session', true)])).toBe(true);
    expect(resolveStored('staffSignIn', none, [lv('session', true)])).toBe(true);
  });

  it('takes the most specific value on other classes', () => {
    const d = deriveField('flow', BASELINE_INPUT);
    expect(resolveStored('flow', d, [lv('org', 'choose'), lv('session', 'auto')])).toBe('auto');
    expect(resolveStored('flow', d, [])).toBe('auto');
  });
});
