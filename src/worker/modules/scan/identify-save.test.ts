import { describe, expect, it } from 'vitest';
import { assertIdentifySave } from './identify-save.ts';

describe('assertIdentifySave', () => {
  it('lets staff devices save any setting', () => {
    for (const role of ['scan'])
      for (const value of ['off', 'allowed', 'default', undefined] as const)
        expect(() => assertIdentifySave(role, value)).not.toThrow();
  });

  it('refuses allowed and default on kiosk, customer and monitor devices', () => {
    for (const role of ['kiosk', 'customer', 'monitor'])
      for (const value of ['allowed', 'default'] as const)
        expect(() => assertIdentifySave(role, value)).toThrow(
          expect.objectContaining({ code: 'IDENTIFY_DEVICE' }),
        );
  });

  it('lets those devices save off or nothing', () => {
    for (const role of ['kiosk', 'customer', 'monitor']) {
      expect(() => assertIdentifySave(role, 'off')).not.toThrow();
      expect(() => assertIdentifySave(role, undefined)).not.toThrow();
    }
  });
});
