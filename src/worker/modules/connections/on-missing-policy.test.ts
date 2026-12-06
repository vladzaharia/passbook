import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../platform/errors.ts';
import { assertOnMissing, effectiveOnMissing } from './on-missing-policy.ts';
import type { ConnectionRow } from './repo.ts';

const def = { type: 'http-json' };
const list = { baseUrl: 'https://api.example.com', list: { path: '/members', listing: 'feed' } };
const flagged = { ...list, list: { path: '/members', deletedPointer: '/gone' } };

describe('assertOnMissing', () => {
  it.each(['flag', 'void'] as const)('refuses %s on a list without a deleted flag', (policy) => {
    for (const mode of ['poll', 'manual']) {
      expect(() => assertOnMissing(def, list, mode, policy)).toThrow(ValidationError);
    }
    try {
      assertOnMissing(def, list, 'poll', policy);
    } catch (error) {
      expect(error).toMatchObject({
        code: 'ON_MISSING_UNSUPPORTED',
        status: 422,
        message:
          'This list cannot tell when a record is removed. Set a Deleted flag or keep passes.',
      });
    }
  });

  it('accepts keep, webhook mode, a deleted flag, a fetch-only config and other connectors', () => {
    expect(() => assertOnMissing(def, list, 'poll', 'keep')).not.toThrow();
    expect(() => assertOnMissing(def, list, 'webhook', 'void')).not.toThrow();
    expect(() => assertOnMissing(def, flagged, 'poll', 'void')).not.toThrow();
    expect(() =>
      assertOnMissing(def, { baseUrl: 'https://a.example' }, 'poll', 'flag'),
    ).not.toThrow();
    expect(() => assertOnMissing({ type: 'csv-url' }, list, 'poll', 'void')).not.toThrow();
  });
});

describe('effectiveOnMissing', () => {
  const conn = (
    config: Record<string, unknown>,
    mode: string,
    onMissing: 'keep' | 'flag' | 'void',
  ) => ({ connectorType: 'http-json', config, mode, onMissing }) as ConnectionRow;

  it('acts as keep where a removal cannot be seen, and as stored elsewhere', () => {
    expect(effectiveOnMissing(conn(list, 'poll', 'void'))).toBe('keep');
    expect(effectiveOnMissing(conn(list, 'webhook', 'void'))).toBe('void');
    expect(effectiveOnMissing(conn(flagged, 'poll', 'flag'))).toBe('flag');
  });
});
