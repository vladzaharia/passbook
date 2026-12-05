import { describe, expect, it } from 'vitest';
import {
  alertProblems,
  aliasedAlerts,
  docCodes,
  findUncodedLogs,
  loggedCodes,
} from './check-log-codes.ts';

describe('findUncodedLogs', () => {
  it('flags warn and error calls without a code or error', () => {
    const text = [
      "ctx.log.warn('a', { orgId });",
      "ctx.log.error('b');",
      "log?.warn('c', { code: 'X' });",
      "base.log.error('d', { error });",
      "ctx.log.info('e', { orgId });",
      "ctx.log.warn('f', data);",
    ].join('\n');
    expect(findUncodedLogs('/x.ts', text).map((s) => s.slice(s.lastIndexOf(':')))).toEqual([
      ':1',
      ':2',
    ]);
  });
});

describe('alert codes', () => {
  const doc =
    '## Alerts\n\n| Code | W |\n| --- | --- |\n| `A_B` | wallet |\n| `x.y` | aux |\n\n## Next\n| `OTHER` |';
  const base = {
    rules: [
      { code: 'A_B', worker: 'wallet' as const, fields: ['hook'] },
      { code: 'x.y', worker: 'aux' as 'wallet' | 'polaris-binding' },
    ],
    wallet: [{ code: 'A_B', level: 'error' }],
    aux: { 'polaris-binding': [] as { code: string; level: string }[] },
    doc,
  };

  it('reads logger codes with their level and aux alert() codes', () => {
    expect(
      loggedCodes('/x.ts', "ctx.log.error('e', { code: 'A_B' }); log.info('i', { code: 'C' });"),
    ).toEqual([
      { code: 'A_B', level: 'error' },
      { code: 'C', level: 'info' },
    ]);
    expect(aliasedAlerts("alert(\n 'error', 'x.y', {});alert('info','no',{})")).toEqual([
      { level: 'error', code: 'x.y' },
    ]);
  });

  it('reads the Alerts table and alert-on sentences only', () => {
    expect(docCodes(`${doc}\nAlert on \`Q\` and \`r.s\`.`)).toEqual({
      alertOn: ['Q', 'r.s'],
      table: ['A_B', 'x.y'],
    });
  });

  it('passes when list, code and docs agree', () => {
    const rules = [{ code: 'A_B', worker: 'wallet' as const, fields: ['hook'] }];
    expect(alertProblems({ ...base, rules, doc: doc.replace(/\| `x.y`.*\n/, '') })).toEqual([]);
  });

  it('flags a missing log, an info-only log, a missing alert() and a missing table row', () => {
    expect(alertProblems({ ...base, wallet: [] })).toEqual([
      expect.stringContaining('A_B: no log call'),
      expect.stringContaining('x.y: no alert() call'),
    ]);
    expect(alertProblems({ ...base, wallet: [{ code: 'A_B', level: 'info' }] })[0]).toContain(
      'only logged at info',
    );
    expect(alertProblems({ ...base, doc: '## Alerts\n' })).toHaveLength(3);
  });

  it('flags alert-on codes outside the list and table rows outside the list', () => {
    const problems = alertProblems({
      ...base,
      doc: `${doc}\n| \`Z\` | w |\nAlert on \`Q\`.`,
    });
    expect(problems.some((p) => p.includes('"alert on" Q'))).toBe(true);
  });

  it('refuses fields that could carry a secret or identity', () => {
    for (const f of ['apiToken', 'pin', 'ipPrefix', 'target', 'email']) {
      const rules = [{ code: 'A_B', worker: 'wallet' as const, fields: [f] }];
      expect(alertProblems({ ...base, rules, doc: doc.replace(/\| `x.y`.*\n/, '') })).toEqual([
        expect.stringContaining(`field "${f}"`),
      ]);
    }
  });
});
