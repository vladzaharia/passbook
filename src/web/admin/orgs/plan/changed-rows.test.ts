import { describe, expect, it } from 'vitest';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import type { PassSetup } from '@/shared/contracts/pass-setup.ts';
import { changedRows, kindLabel } from './changed-rows.ts';

const item = (
  key: string,
  extra: Partial<OrgEntitlementsDto['items'][number]> = {},
): OrgEntitlementsDto['items'][number] =>
  ({
    key,
    value: 1,
    presetValue: 0,
    source: 'preset',
    note: null,
    expiresAt: null,
    ...extra,
  }) as OrgEntitlementsDto['items'][number];

const dto = (items: OrgEntitlementsDto['items']): OrgEntitlementsDto => ({
  orgId: 'o1',
  preset: 'standard',
  presetLabel: 'Season Pass',
  revision: 1,
  updatedAt: 0,
  items,
  presets: [],
});

const setup = (held: boolean) =>
  ({
    channels: {
      google: {
        account: { state: held ? 'held' : 'on', hold: held ? { at: 5, reason: 'Review' } : null },
      },
      samsung: {},
    },
  }) as unknown as PassSetup;

describe('changedRows', () => {
  it('lists overrides in area order, then holds, and nothing else', () => {
    const rows = changedRows(
      dto([
        item('passes.live', { source: 'override', value: 9, presetValue: 3, note: 'Pilot' }),
        item('api.keys', { source: 'override' }),
        item('nfc'),
      ]),
      setup(true),
      0,
    );
    expect(rows.map((r) => (r.kind === 'override' ? r.key : r.kind))).toEqual([
      'api.keys',
      'passes.live',
      'hold',
    ]);
    expect(rows[1]).toMatchObject({ planValue: 3, value: 9, note: 'Pilot', expired: false });
    expect(rows[2]).toMatchObject({ channel: 'google', reason: 'Review', at: 5 });
  });

  it('marks an override past its expiry', () => {
    const [row] = changedRows(
      dto([item('api.keys', { source: 'override', expiresAt: 100 })]),
      undefined,
      200,
    );
    expect(row).toMatchObject({ expired: true, expiresAt: 100 });
  });

  it('sorts expired overrides first, each group in area order', () => {
    const rows = changedRows(
      dto([
        item('api.keys', { source: 'override' }),
        item('passes.live', { source: 'override', expiresAt: 100 }),
        item('webhooks', { source: 'override', expiresAt: 100 }),
      ]),
      undefined,
      200,
    );
    expect(rows.map((r) => (r.kind === 'override' ? r.key : r.kind))).toEqual([
      'webhooks',
      'passes.live',
      'api.keys',
    ]);
  });

  it('words every source kind, and an unknown one reads Changed', () => {
    for (const kind of ['override', 'hold', 'addon', 'pack', 'doorday', 'overlay', 'notice']) {
      expect(kindLabel(kind)).not.toBe(kind);
    }
    expect(kindLabel('doorday')).toBe('Door day');
    expect(kindLabel('mystery')).toBe('Changed');
  });

  it('is empty with no data or no changes', () => {
    expect(changedRows(undefined, undefined)).toEqual([]);
    expect(changedRows(dto([item('api.keys')]), setup(false))).toEqual([]);
  });
});
