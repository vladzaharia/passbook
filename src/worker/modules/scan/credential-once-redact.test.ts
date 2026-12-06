import { expect, it } from 'vitest';
import { z } from 'zod';
import { StaffPinSchema } from '../../../shared/contracts/scanners.ts';
import { withoutSecrets } from './credential-once.ts';

it('stores only the fields the schema names, with the secret null', () => {
  const stored = withoutSecrets(StaffPinSchema, { pin: '123456', extra: 'a field added later' }, [
    'pin',
  ]);
  expect(stored).toEqual({ pin: null });
});

it('keeps the other named fields', () => {
  const schema = z.object({ id: z.string(), code: z.string() });
  expect(withoutSecrets(schema, { id: 'a', code: 'ABC', note: 'x' }, ['code'])).toEqual({
    id: 'a',
    code: null,
  });
});
