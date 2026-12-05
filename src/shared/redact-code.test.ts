import { describe, expect, it } from 'vitest';
import { redactString } from './redact.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

describe('redactString on a scan code', () => {
  it('hides the code in either case', () => {
    expect(redactString(`code ${CODE}`)).toBe('code [redacted code]');
    expect(redactString(`code ${CODE.toLowerCase()}`)).toBe('code [redacted code]');
  });

  it('hides the code with spaces or hyphens between groups', () => {
    const grouped = `${CODE.slice(0, 4)}-${CODE.slice(4, 8)} ${CODE.slice(8, 12)}-${CODE.slice(12, 16)} ${CODE.slice(16, 20)}-${CODE.slice(20, 24)} ${CODE.slice(24)}`;
    expect(redactString(`x ${CODE.replace(/(.{4})/g, '$1 ').trim()} y`)).toBe(
      'x [redacted code] y',
    );
    expect(redactString(grouped)).toBe('[redacted code]');
  });

  it('leaves ordinary text alone', () => {
    expect(redactString('scan code for the pass')).toBe('scan code for the pass');
  });
});
