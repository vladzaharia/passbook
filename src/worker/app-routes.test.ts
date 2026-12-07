import { expect, it } from 'vitest';
import { fakeAuth } from '../../test/helpers/index.ts';
import { createApp } from './app.ts';
import { orgSsoStatusOfHandler } from './platform/openapi.ts';

it('mounts the route table in a fixed order', async () => {
  const app = createApp({ stores: fakeAuth().stores });
  // The org sign-on status shows on a route's own entry, so a declaration change is a visible diff.
  const sso = (r: (typeof app.routes)[number]) => {
    const status = orgSsoStatusOfHandler(r.handler);
    return status && status !== 'none' ? ` orgSso:${status}` : '';
  };
  const table = app.routes.map((r) => `${r.method} ${r.path}${sso(r)}`).join('\n');
  await expect(`${table}\n`).toMatchFileSnapshot('__snapshots__/app-routes.txt');
});
