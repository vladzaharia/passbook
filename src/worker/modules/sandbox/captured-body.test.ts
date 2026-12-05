import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { openBody, sealBody } from './captured-body.ts';

describe('captured body', () => {
  it('opens what it sealed and refuses a stored body without the seal', async () => {
    const env = await makeEnv();
    const sealed = await sealBody(env, 'c1', 'o1', '<p>hi</p>');
    expect(await openBody(env, 'c1', 'o1', sealed)).toBe('<p>hi</p>');
    await expect(openBody(env, 'c1', 'o1', '<p>hi</p>')).rejects.toMatchObject({
      code: 'CAPTURE_BODY_UNSEALED',
    });
  });
});
