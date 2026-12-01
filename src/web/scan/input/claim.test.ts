import { describe, expect, it, vi } from 'vitest';
import { badgeReadOf, createInputClaims } from './claim.ts';
import type { RawRead } from './types.ts';

const origins = ['https://scan.test'];
const sources: RawRead[] = [
  { method: 'camera', code: 'PBR1G-abc', format: 'qr' },
  { method: 'wedge', code: 'PBR1G-abc' },
  { method: 'nfc', code: 'PBR1G-abc' },
  { method: 'nfc', tag: { uid: '04a2b3c4d5e6f7', tech: 'unknown', source: 'webnfc' } },
];

describe('input claims', () => {
  it.each(sources)('routes a $method read to the sheet while it holds the input', (raw) => {
    const claims = createInputClaims({ origins });
    const consumer = { read: vi.fn(), refused: vi.fn() };
    const release = claims.acquire('badge', consumer);
    expect(release).not.toBeNull();
    expect(claims.route(raw)).toBe(true);
    expect(consumer.read).toHaveBeenCalledTimes(1);
    expect(consumer.refused).not.toHaveBeenCalled();
  });

  it('leaves every read to the door when no sheet holds the input', () => {
    const claims = createInputClaims({ origins });
    for (const raw of sources) expect(claims.route(raw)).toBe(false);
    expect(claims.held()).toBe(false);
  });

  it('is exclusive: a second acquire fails until the first releases', () => {
    const claims = createInputClaims({ origins });
    const a = { read: vi.fn() };
    const b = { read: vi.fn() };
    const release = claims.acquire('badge', a);
    expect(claims.acquire('badge', b)).toBeNull();
    release?.();
    expect(claims.acquire('badge', b)).not.toBeNull();
  });

  it('sends a read after release to the door, and a stale release frees nothing', () => {
    const claims = createInputClaims({ origins });
    const a = { read: vi.fn() };
    const release = claims.acquire('badge', a);
    release?.();
    expect(claims.route(sources[0] as RawRead)).toBe(false);
    expect(a.read).not.toHaveBeenCalled();
    const b = { read: vi.fn() };
    claims.acquire('badge', b);
    release?.();
    expect(claims.held()).toBe(true);
  });

  it('keeps non-badge reads from the door and from the consumer', () => {
    const claims = createInputClaims({ origins });
    const consumer = { read: vi.fn(), refused: vi.fn() };
    claims.acquire('badge', consumer);
    const lookup: RawRead = { method: 'manual', passId: 'p1' };
    const portal: RawRead = { method: 'camera', code: 'PBR1W-handle-123456' };
    const ownLink: RawRead = { method: 'camera', code: 'https://scan.test/p/abc' };
    for (const raw of [lookup, portal, ownLink]) expect(claims.route(raw)).toBe(true);
    expect(consumer.read).not.toHaveBeenCalled();
    expect(consumer.refused).toHaveBeenCalledTimes(3);
  });

  it('builds only the contract read: a code or a tag, no kind or level', () => {
    expect(badgeReadOf({ method: 'camera', code: ' PBR1G-abc\n', format: 'qr' }, origins)).toEqual({
      code: 'PBR1G-abc',
      method: 'camera',
    });
    const tag = badgeReadOf(sources[3] as RawRead, origins);
    expect(Object.keys(tag ?? {}).sort()).toEqual(['method', 'tag']);
  });
});
