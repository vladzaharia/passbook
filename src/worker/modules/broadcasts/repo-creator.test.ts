import { describe, expect, it } from 'vitest';
import type { Binds, GrantScope } from '../../platform/authority-principal.ts';
import { creatorIsActive, creatorLive } from './repo-creator.ts';

const binds = { bind: () => '?', params: [] } as unknown as Binds;
const scope = {} as GrantScope;
const row = (type: string, id: string | null) =>
  ({
    created_by_type: type,
    created_by_id: id,
    created_at: 1,
    kind: 'message',
    mode: 'live',
    org_id: 'o',
  }) as never;

describe('creatorLive', () => {
  it('passes a system creator and a missing id', () => {
    expect(creatorLive(row('system', null), 1).ok(binds, scope)).toBe('1 = 1');
    expect(creatorLive(row('system', 's'), 1).ok(binds, scope)).toBe('1 = 1');
  });

  it('refuses an unknown creator type', () => {
    expect(creatorLive(row('robot', 'x'), 1).ok(binds, scope)).toBe('1 = 0');
  });
});

describe('creatorIsActive', () => {
  it('refuses an unknown creator type and passes a system one', async () => {
    const db = {} as D1Database;
    expect(await creatorIsActive(db, row('robot', 'x'), 1)).toBe(false);
    expect(await creatorIsActive(db, row('system', 's'), 1)).toBe(true);
  });
});
