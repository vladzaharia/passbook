import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_VIEW_LEVEL,
  downgradeCustomerView,
  LiveHelloQuerySchema,
  ScanCustomerViewReadSchema,
  ScanCustomerViewSchema,
  VERDICT_GLYPHS_DESK,
  VERDICT_GLYPHS_GO,
} from './scan-customer.ts';

const base = {
  v: 1,
  ref: 'r1',
  at: 1,
  where: 'Front door',
  band: { headline: 'Welcome', sub: null },
  greet: null,
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
} as const;
const sha = 'a'.repeat(64);
const view = (extra: Record<string, unknown> = {}) => ({ ...base, screen: 'ok', ...extra });
const ok = (extra: Record<string, unknown>, screen = 'ok') =>
  ScanCustomerViewSchema.safeParse({ ...base, screen, ...extra }).success;

describe('ScanCustomerViewSchema, level 2', () => {
  it('is level 2 and a level-1 body still parses', () => {
    expect(CUSTOMER_VIEW_LEVEL).toBe(2);
    for (const screen of ['ready', 'review', 'ok', 'see_desk']) expect(ok({}, screen)).toBe(true);
  });
  it('takes liveCode on ok, ready and review and refuses it on hold and see_desk', () => {
    for (const screen of ['ok', 'ready', 'review'])
      expect(ok({ liveCode: true }, screen)).toBe(true);
    for (const screen of ['hold', 'see_desk']) expect(ok({ liveCode: true }, screen)).toBe(false);
    expect(ok({ liveCode: false })).toBe(false);
  });
  it('knows hold', () => {
    expect(ok({}, 'hold')).toBe(true);
  });
  it('takes every level-2 field on ok', () => {
    expect(
      ok({
        partial: true,
        direction: 'in',
        progress: { n: 3, goal: 10 },
        until: 'Good until 1:07 PM',
        glyph: 'check',
        mark: sha,
        route: 'ahead-left',
        lane: 'Lane 2',
      }),
    ).toBe(true);
  });

  it('bounds each field', () => {
    expect(ok({ partial: false })).toBe(false);
    expect(ok({ direction: 'sideways' })).toBe(false);
    expect(ok({ progress: { n: 21, goal: 21 } })).toBe(false);
    expect(ok({ progress: { n: 0, goal: 0 } })).toBe(false);
    expect(ok({ progress: { n: 5, goal: 4 } })).toBe(false);
    expect(ok({ progress: { n: 20, goal: 20 } })).toBe(true);
    expect(ok({ until: 'x'.repeat(24) })).toBe(true);
    expect(ok({ until: 'x'.repeat(25) })).toBe(false);
    expect(ok({ mark: 'abc' })).toBe(false);
    expect(ok({ route: 'diagonal' })).toBe(false);
    expect(ok({ lane: 'x'.repeat(10) })).toBe(true);
    expect(ok({ lane: 'x'.repeat(11) })).toBe(false);
    expect(ok({ glyph: 'rocket' })).toBe(false);
  });

  it('keeps partial to ok', () => {
    expect(ok({ partial: true }, 'ok')).toBe(true);
    for (const screen of ['ready', 'review', 'hold', 'see_desk']) {
      expect(ok({ partial: true }, screen)).toBe(false);
    }
  });
  it('keeps progress to ok and review', () => {
    const progress = { n: 1, goal: 5 };
    expect(ok({ progress }, 'ok')).toBe(true);
    expect(ok({ progress }, 'review')).toBe(true);
    for (const screen of ['ready', 'hold', 'see_desk'])
      expect(ok({ progress }, screen)).toBe(false);
  });
  it('keeps until off hold and see_desk', () => {
    expect(ok({ until: 'Good until 1:07 PM' }, 'ok')).toBe(true);
    expect(ok({ until: 'Good until 1:07 PM' }, 'hold')).toBe(false);
    expect(ok({ until: 'Good until 1:07 PM' }, 'see_desk')).toBe(false);
  });
  it('pairs the glyph family with the verdict', () => {
    for (const glyph of VERDICT_GLYPHS_GO) {
      expect(ok({ glyph }, 'ok')).toBe(true);
      expect(ok({ glyph }, 'hold')).toBe(false);
      expect(ok({ glyph }, 'see_desk')).toBe(false);
    }
    for (const glyph of VERDICT_GLYPHS_DESK) {
      expect(ok({ glyph }, 'hold')).toBe(true);
      expect(ok({ glyph }, 'see_desk')).toBe(true);
      expect(ok({ glyph }, 'ok')).toBe(false);
    }
  });
  it('still refuses an unknown key', () => {
    expect(ok({ reason: 'expired' })).toBe(false);
    expect(ok({ future: true })).toBe(false);
  });
});

describe('ScanCustomerViewReadSchema', () => {
  it('strips an unknown key instead of refusing it', () => {
    const parsed = ScanCustomerViewReadSchema.parse(view({ future: 1 }));
    expect(parsed).not.toHaveProperty('future');
  });
  it('reads an unknown screen as see_desk', () => {
    expect(ScanCustomerViewReadSchema.parse(view({ screen: 'queued' })).screen).toBe('see_desk');
  });
  it('reads liveCode as absent on an unknown screen and on see_desk', () => {
    for (const screen of ['queued', 'see_desk', 'hold']) {
      const parsed = ScanCustomerViewReadSchema.parse(view({ screen, liveCode: true }));
      expect(parsed.liveCode).toBeUndefined();
    }
    expect(ScanCustomerViewReadSchema.parse(view({ screen: 'ok', liveCode: true })).liveCode).toBe(
      true,
    );
  });
  it('reads an unreadable level-2 field as absent and keeps the rest', () => {
    const parsed = ScanCustomerViewReadSchema.parse(
      view({ glyph: 'rocket', route: 'diagonal', until: 5, direction: 'in', partial: true }),
    );
    expect(parsed.glyph).toBeUndefined();
    expect(parsed.route).toBeUndefined();
    expect(parsed.until).toBeUndefined();
    expect(parsed.direction).toBe('in');
    expect(parsed.partial).toBe(true);
    expect(parsed.band.headline).toBe('Welcome');
  });
  it('keeps liveCode and reads an unreadable one as absent', () => {
    expect(ScanCustomerViewReadSchema.parse(view({ liveCode: true })).liveCode).toBe(true);
    expect(ScanCustomerViewReadSchema.parse(view({ liveCode: 'yes' })).liveCode).toBeUndefined();
  });
  it('still refuses a body that is not a view', () => {
    expect(ScanCustomerViewReadSchema.safeParse({ screen: 'ok' }).success).toBe(false);
  });
});

describe('LiveHelloQuerySchema', () => {
  it('reads the level a screen device speaks', () => {
    expect(LiveHelloQuerySchema.parse({ level: '2' }).level).toBe(2);
  });
  it('reads a missing or unreadable level as absent, so the server speaks level 1', () => {
    expect(LiveHelloQuerySchema.parse({}).level).toBeUndefined();
    expect(LiveHelloQuerySchema.parse({ level: 'two' }).level).toBeUndefined();
    expect(LiveHelloQuerySchema.parse({ level: '0' }).level).toBeUndefined();
    expect(LiveHelloQuerySchema.parse({ level: '10' }).level).toBeUndefined();
  });
});

describe('downgradeCustomerView', () => {
  const full = ScanCustomerViewSchema.parse(
    view({
      liveCode: true,
      partial: true,
      direction: 'out',
      progress: { n: 1, goal: 2 },
      until: 'Good until 1:07 PM',
      glyph: 'check',
      mark: sha,
      route: 'left',
      lane: '2',
    }),
  );
  const LEVEL2 = [
    'liveCode',
    'partial',
    'direction',
    'progress',
    'until',
    'glyph',
    'mark',
    'route',
    'lane',
  ];

  it('drops every level-2 key for level 1 and for an absent level', () => {
    for (const level of [undefined, 1]) {
      const down = downgradeCustomerView(full, level);
      for (const key of LEVEL2) expect(down).not.toHaveProperty(key);
      expect(down.band).toEqual(full.band);
      expect(ScanCustomerViewSchema.safeParse(down).success).toBe(true);
    }
  });
  it('maps hold to see_desk below level 2, and only then', () => {
    const hold = ScanCustomerViewSchema.parse(view({ screen: 'hold', glyph: 'bell' }));
    expect(downgradeCustomerView(hold).screen).toBe('see_desk');
    expect(ScanCustomerViewSchema.safeParse(downgradeCustomerView(hold)).success).toBe(true);
    expect(downgradeCustomerView(hold, 2)).toBe(hold);
  });
  it('leaves other screens alone', () => {
    const desk = ScanCustomerViewSchema.parse(view({ screen: 'see_desk' }));
    expect(downgradeCustomerView(desk).screen).toBe('see_desk');
    expect(downgradeCustomerView(full, 2)).toBe(full);
    expect(downgradeCustomerView(full, 9)).toBe(full);
  });
});
