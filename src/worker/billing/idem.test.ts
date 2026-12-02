import { describe, expect, it } from 'vitest';
import { IDEM_MAX, idem } from './idem.ts';

const UUID = '01890000-0000-7000-8000-000000000000';

describe('idempotency keys', () => {
  it('has stable shapes', () => {
    expect(idem.customerSync('org1', 3)).toBe('cust:org1:r3');
    expect(idem.customerClose('org1', 3)).toBe('cust:org1:r3:close');
    expect(idem.statementSubmit('s1', 2)).toBe('stmt:s1:r2:submit');
    expect(idem.statementLine('s1', 2, 4)).toBe('stmt:s1:r2:line:4');
    expect(idem.invoiceFinalize('s1', 2)).toBe('stmt:s1:r2:finalize');
    expect(idem.invoiceVoid('s1')).toBe('stmt:s1:void');
  });

  it('keeps every key under 200 characters for uuid ids', () => {
    const keys = [
      idem.customerSync(UUID, 999999),
      idem.customerClose(UUID, 1),
      idem.statementSubmit(UUID, 999999),
      idem.statementLine(UUID, 999999, 99999),
      idem.invoiceFinalize(UUID, 999999),
      idem.invoiceVoid(UUID),
    ];
    for (const key of keys) expect(key.length).toBeLessThan(IDEM_MAX);
  });

  it('refuses a key over the limit', () => {
    expect(() => idem.customerClose('x'.repeat(IDEM_MAX), 1)).toThrow();
  });
});
