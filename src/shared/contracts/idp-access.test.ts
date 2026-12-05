import { expect, it } from 'vitest';
import { GroupNewKeySchema } from './idp-access.ts';

it.each(['staff', 'beta', 'console'])('reserves the group key %s', (key) => {
  const r = GroupNewKeySchema.safeParse(key);
  expect(r.success).toBe(false);
  expect(r.error?.issues[0]?.message).toBe('This key is reserved.');
});
