import { describe, expect, it } from 'vitest';
import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import type { InclusionItem, InclusionSource } from '@/web/billing/inclusions/item.ts';
import { areaSummary } from './area-summary.ts';

const item = (
  key: string,
  value: EntitlementValue,
  source: InclusionSource = 'preset',
  expired = false,
): InclusionItem => ({ key: key as EntitlementKey, value, source, expired });

describe('areaSummary', () => {
  const cases: [
    string,
    string,
    InclusionItem[],
    { changed: number; headline: string; on: number; total?: number },
  ][] = [
    [
      'limits read value and noun, lead keys in order',
      'Passes and people',
      [item('email.perDay', 12000, 'override'), item('templates', 10), item('messages.perDay', 10)],
      { changed: 1, headline: '12,000 emails a day · 10 templates · 10 broadcasts a day', on: 3 },
    ],
    [
      'no limit reads Unlimited',
      'Passes and people',
      [item('email.perDay', null), item('templates', 0), item('messages.perDay', 4)],
      { changed: 0, headline: 'Unlimited emails a day · 4 broadcasts a day', on: 2 },
    ],
    [
      'off leads are skipped',
      'API',
      [item('api.keys', 0), item('api.rateTier', 't600'), item('api.orgRate', 't1200')],
      { changed: 0, headline: '600 a minute · 1,200 a minute', on: 2 },
    ],
    [
      'all off reads Off',
      'Data',
      [item('audit.retentionDays', 0), item('audit.export', 0), item('reports.full', 0)],
      { changed: 0, headline: 'Off', on: 0 },
    ],
    [
      'wallets lead with the channels',
      'Wallets and delivery',
      [item('wallet.google', 1), item('wallet.samsung', 1), item('print', 1), item('nfc', 'basic')],
      { changed: 0, headline: 'Google, Samsung, paper · Basic NFC tags', on: 4, total: 5 },
    ],
    [
      'days read as years or months',
      'Data',
      [item('audit.retentionDays', 365), item('audit.export', 1)],
      { changed: 0, headline: '1 year audit log · Audit log export', on: 2 },
    ],
    [
      'expired and unknown sources are counted as the rules say',
      'Integrations',
      [
        item('connections', 3, 'override', true),
        item('webhooks', 1, 'addon'),
        item('webhooks.endpoints', 4, 'preset'),
      ],
      { changed: 1, headline: '3 connections · Webhooks · 4 webhook endpoints', on: 3 },
    ],
    [
      'an unknown group falls back to its own rows',
      'Nope',
      [item('nope.a', 1), item('nope.b', 0)],
      { changed: 0, headline: 'nope.a', on: 1 },
    ],
  ];
  for (const [name, title, items, want] of cases) {
    it(name, () => {
      const got = areaSummary(title, items);
      expect(got.changed).toBe(want.changed);
      expect(got.on).toBe(want.on);
      expect(got.total).toBe(want.total ?? items.length);
      expect(got.headline).toBe(want.headline);
      expect(got.dots).toHaveLength(want.total ?? items.length);
    });
  }

  it('never prints "0 changed"', () => {
    expect(areaSummary('Data', [item('audit.export', 1)]).text).not.toMatch(/0 changed/);
    expect(areaSummary('Data', [item('audit.export', 1, 'override')]).text).toMatch(
      /^1 changed · /,
    );
  });

  it('counts option lines, and never says Off while a line is on', () => {
    const s = areaSummary('API', [item('api', 'read'), item('api.keys', 0)]);
    expect(s.total).toBe(3);
    expect(s.on).toBe(1);
    expect(s.dots).toEqual([true, false, false]);
    expect(s.headline).toBe('API read');
  });

  it('counts changed lines, not features', () => {
    const planned = { ...item('api', 'full', 'override'), planValue: 'read' as EntitlementValue };
    expect(areaSummary('API', [planned]).changed).toBe(1);
  });
});
