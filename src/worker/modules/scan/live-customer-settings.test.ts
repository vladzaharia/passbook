import { describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseCustomer } from './live-customer-settings.ts';

function ctxOf() {
  const warn = vi.fn();
  return { ctx: { log: { warn } } as unknown as ServiceContext, warn };
}

describe('parseCustomer (the live render path)', () => {
  it('reads a valid block', () => {
    const { ctx, warn } = ctxOf();
    const raw = JSON.stringify({ customer: { greet: true, showDraft: false } });
    expect(parseCustomer(ctx, 'org', raw)).toMatchObject({ greet: true, showDraft: false });
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives defaults when there is no session or no block', () => {
    const { ctx, warn } = ctxOf();
    expect(parseCustomer(ctx, 'org', null)).toEqual({});
    expect(parseCustomer(ctx, 'org', '{}')).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['broken json', '{nope'],
    ['not an object', '[1]'],
    ['an unreadable block', JSON.stringify({ customer: { greet: 'yes' } })],
    ['a non-string value', 42],
  ])('shows no name and no balance for %s, and logs', (_n, raw) => {
    const { ctx, warn } = ctxOf();
    expect(parseCustomer(ctx, 'org-1', raw)).toEqual({ greet: false, showDraft: false });
    expect(warn).toHaveBeenCalledWith('scan.customer_settings_unreadable', {
      orgId: 'org-1',
      code: 'SCAN_CUSTOMER_SETTINGS_UNREADABLE',
    });
  });
});
