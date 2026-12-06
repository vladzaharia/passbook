import { describe, expect, it } from 'vitest';
import { boundedResponse } from './runtime-core.ts';

describe('boundedResponse', () => {
  it('passes a body within the cap and keeps status and headers', async () => {
    const out = boundedResponse(new Response('ok', { status: 201, headers: { 'x-a': '1' } }), 8);
    expect(out.status).toBe(201);
    expect(out.headers.get('x-a')).toBe('1');
    expect(await out.text()).toBe('ok');
  });

  it('errors the read of a body past the cap', async () => {
    const out = boundedResponse(new Response('0123456789'), 4);
    await expect(out.text()).rejects.toThrow('too long');
  });

  it('refuses a declared length past the cap', () => {
    const big = new Response('x', { headers: { 'content-length': '99' } });
    expect(() => boundedResponse(big, 4)).toThrow();
  });

  it('leaves a bodiless response alone', () => {
    const none = new Response(null, { status: 204 });
    expect(boundedResponse(none, 4)).toBe(none);
  });
});
