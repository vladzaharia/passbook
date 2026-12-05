import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { handleError } from './error-handler.ts';
import { createRouter, register } from './openapi.ts';

const schema = z.strictObject({ a: z.string().optional() });

const build = (guard: boolean) => {
  const app = createRouter();
  app.onError(handleError);
  // A guard that already read the body, as the platform key gate does.
  if (guard)
    app.use('*', async (c, next) => {
      await c.req.text();
      await next();
    });
  const spec = { method: 'post', summary: 'x', public: true, body: schema } as const;
  register(
    app,
    't',
    { ...spec, path: '/opt-in', bodyOptional: true, emptyBodyAsEmpty: true },
    (c) => c.json({ body: c.req.valid('json') }),
  );
  register(app, 't', { ...spec, path: '/optional', bodyOptional: true }, (c) =>
    c.json({ body: c.req.valid('json') }),
  );
  register(app, 't', { ...spec, path: '/required' }, (c) => c.json({ body: c.req.valid('json') }));
  return app;
};

const post = (app: ReturnType<typeof build>, path: string, type: string | null, body?: string) =>
  app.request(path, {
    method: 'POST',
    headers: type ? { 'content-type': type } : {},
    ...(body === undefined ? {} : { body }),
  });

describe.each([false, true])('an empty JSON body (guard read it: %s)', (guard) => {
  const app = build(guard);
  const json = 'application/json';
  it.each([
    ['empty', json, ''],
    ['blank', json, '  \n'],
    ['charset', 'application/json; charset=utf-8', ''],
    ['problem+json', 'application/problem+json', ''],
  ])('is {} on an opted-in route: %s', async (_n, type, body) => {
    const res = await post(app, '/opt-in', type, body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ body: {} });
  });
  it('keeps a body and still refuses malformed JSON', async () => {
    expect(await (await post(app, '/opt-in', json, '{"a":"x"}')).json()).toEqual({
      body: { a: 'x' },
    });
    expect((await post(app, '/opt-in', json, '{bad')).status).toBe(400);
    expect((await post(app, '/opt-in', json, '{"b":1}')).status).toBe(422);
  });
  it('does not change a route that did not opt in', async () => {
    expect((await post(app, '/optional', json, '')).status).toBe(400);
  });
  it('does not change a required body', async () => {
    expect((await post(app, '/required', json, '')).status).toBe(400);
  });
  it('leaves a non-JSON type alone', async () => {
    expect((await post(app, '/opt-in', 'text/plain', '')).status).toBe(
      (await post(app, '/optional', 'text/plain', '')).status,
    );
  });
});
