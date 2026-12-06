import { describe, expect, it } from 'vitest';
import { onMissingWorks } from './connections-on-missing.ts';

const list = { recordsPointer: '/items', listing: 'feed' };

describe('onMissingWorks', () => {
  it('refuses an http-json list without a deleted flag outside webhook mode', () => {
    for (const mode of ['poll', 'manual', 'snapshot']) {
      expect(onMissingWorks('http-json', { list }, mode)).toBe(false);
    }
  });

  it('refuses an incremental list, accepts a full one without a deleted flag', () => {
    expect(
      onMissingWorks('http-json', { list: { ...list, listing: 'full', incremental: {} } }, 'poll'),
    ).toBe(false);
    expect(onMissingWorks('http-json', { list: { ...list, listing: 'full' } }, 'poll')).toBe(true);
    expect(onMissingWorks('http-json', { list: { recordsPointer: '/items' } }, 'manual')).toBe(
      true,
    );
  });

  it('accepts webhook and hybrid mode, a deleted flag, a fetch-only config and other connectors', () => {
    expect(onMissingWorks('http-json', { list }, 'webhook')).toBe(true);
    expect(onMissingWorks('http-json', { list }, 'hybrid')).toBe(true);
    expect(
      onMissingWorks('http-json', { list: { ...list, deletedPointer: '/gone' } }, 'poll'),
    ).toBe(true);
    expect(onMissingWorks('http-json', {}, 'poll')).toBe(true);
    expect(onMissingWorks('csv-url', { list }, 'poll')).toBe(true);
  });
});
