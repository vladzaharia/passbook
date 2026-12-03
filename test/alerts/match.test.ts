import { describe, expect, it } from 'vitest';
import indexSource from '../../workers/alerts/src/index.ts?raw';
import { matchTrace } from '../../workers/alerts/src/match.ts';
import matchSource from '../../workers/alerts/src/match.ts?raw';
import { trace } from './harness.ts';

describe('alerts matching', () => {
  it('matches a main-shape line and an aux-shape line', () => {
    const main = trace({
      lines: [
        [
          'warn',
          JSON.stringify({
            level: 'warn',
            event: 'auth.breakglass_failed',
            at: 1,
            code: 'BREAKGLASS_FAILED',
          }),
        ],
      ],
    });
    const aux = trace({
      scriptName: 'polaris-binding',
      lines: [['error', JSON.stringify({ code: 'binding.drift', bucket: 'x' })]],
    });
    expect(matchTrace([main, aux]).map((h) => [h.worker, h.code])).toEqual([
      ['wallet', 'BREAKGLASS_FAILED'],
      ['polaris-binding', 'binding.drift'],
    ]);
  });

  it('accepts an object message as well as a JSON string', () => {
    const t = trace({ lines: [['error', { code: 'AUTH_DENIED_CAP' }]] });
    expect(matchTrace([t])).toHaveLength(1);
  });

  it('ignores info lines, unknown codes, the wrong worker and unparseable messages', () => {
    const t = trace({
      lines: [
        ['info', JSON.stringify({ code: 'BREAKGLASS_USED' })],
        ['error', JSON.stringify({ code: 'SOMETHING_ELSE' })],
        ['error', JSON.stringify({ code: 'binding.drift' })],
        ['error', 'not json {'],
        ['error', '42'],
      ],
    });
    expect(matchTrace([t])).toEqual([]);
  });

  it('copies only allowlisted fields, redacted', () => {
    const t = trace({
      lines: [
        [
          'error',
          JSON.stringify({
            code: 'CRON_HOOK_FAILED',
            hook: 'mail to ops@example.test',
            error: 'boom',
            token: 'secret',
          }),
        ],
      ],
    });
    const [h] = matchTrace([t]);
    expect(h?.fields).toEqual({ hook: 'mail to [redacted email]' });
  });

  it('makes TAIL_EXCEPTION from the outcome, with the exception name only', () => {
    const t = trace({
      scriptName: 'apple-provisioner',
      outcome: 'exceededCpu',
      exceptions: [{ timestamp: 1, name: 'RangeError', message: 'leaks user@example.test' }],
    });
    const [h] = matchTrace([t]);
    expect(h).toMatchObject({
      code: 'TAIL_EXCEPTION',
      worker: 'apple-provisioner',
      fields: { script: 'apple-provisioner', outcome: 'exceededCpu', exception: 'RangeError' },
    });
    expect(matchTrace([trace({ outcome: 'ok' })])).toEqual([]);
  });

  it('never reads the event (it carries the request url and headers)', () => {
    for (const source of [matchSource, indexSource]) expect(source).not.toMatch(/\.event\b/);
  });
});

describe('alerts matching of long lines', () => {
  it('still matches a long valid line', () => {
    const t = trace({
      lines: [
        [
          'error',
          JSON.stringify({ code: 'CRON_HOOK_FAILED', hook: 'x', stack: 'a'.repeat(20_000) }),
        ],
      ],
    });
    expect(matchTrace([t]).map((h) => h.code)).toEqual(['CRON_HOOK_FAILED']);
  });

  it('matches a line cut short by its code, without fields', () => {
    const whole = JSON.stringify({ code: 'CRON_HOOK_FAILED', hook: 'x', stack: 'a'.repeat(5000) });
    const t = trace({ lines: [['error', whole.slice(0, 600)]] });
    expect(matchTrace([t])).toMatchObject([{ code: 'CRON_HOOK_FAILED', fields: {} }]);
  });
});
