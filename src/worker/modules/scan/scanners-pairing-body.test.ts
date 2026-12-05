import { describe, expect, it } from 'vitest';
import { admin, create, sendRawJson, setupScannerFixture } from './scanners-split-test-fixtures.ts';

setupScannerFixture();

describe('the pairing body', () => {
  const post = (id: string, body = '') =>
    sendRawJson(`/api/v1/scanners/${id}/pairing`, admin(), body);
  it('reads an empty JSON body as {} and still refuses malformed JSON', async () => {
    const { body } = await create({ name: 'Empty body' });
    expect((await post(body.id, '')).status).toBe(200);
    expect((await post(body.id, '{}')).status).toBe(200);
    expect((await post(body.id, '  \n')).status).toBe(200);
    expect((await post(body.id, '{"replaces":"nope"}')).status).toBe(404);
    expect((await post(body.id, '{bad')).status).toBe(400);
  });
});
