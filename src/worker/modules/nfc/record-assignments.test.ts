import { expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { catalogFixture } from './record-catalog-test-fixtures.ts';
import { readyIssue } from './record-issue-test-fixtures.ts';

it('exports only current authorized Test Basic assignment inputs for this pass', async () => {
  const f = await keysetFixture();
  const { issuer, signed } = catalogFixture(f);
  const i = await issuer();
  const data = await readyIssue(f, i, signed);
  const request = { orgId: i.scope.orgId, passId: data.pass.id };
  const post = (
    body: object = request,
    headers = i.admin.headers,
    mode: 'test' | 'live' = 'test',
  ) => f.call(headers, 'POST', '/record-catalogs/assignments', body, mode);
  const response = await post();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const result = await response.json<{ items: object[] }>();
  const { units: _units, ...subject } = data.req.subjects[0]!;
  expect(result.items).toEqual([
    {
      ...subject,
      orgId: request.orgId,
      passId: request.passId,
      templateId: data.pass.templateId,
      hint: expect.stringMatching(/^[0-9A-F]{4}$/),
    },
  ]);
  expect(JSON.stringify(result)).not.toContain(data.req.uid);
  expect((await post({ ...request, units: [] })).status).toBe(422);
  expect((await post(request, {})).status).toBe(401);
  const scanner = await makeScanner(f.kit.fx, { orgId: request.orgId, mode: 'test' });
  expect((await post(request, scanner.headers)).status).toBe(401);
  const operator = await f.member(request.orgId, ['pass_operator'], data.ctx.clock.now());
  expect((await post(request, operator.headers)).status).toBe(403);
  expect((await post(request, i.admin.headers, 'live')).status).toBe(403);
  const other = await issuer();
  expect((await post({ ...request, orgId: other.scope.orgId })).status).toBe(404);
  await run(f.kit.env.DB, 'UPDATE nfc_tags SET lost_at=?,lost_by=? WHERE id=?', [
    data.ctx.clock.now(),
    i.admin.user.id,
    data.tag,
  ]);
  expect(await (await post()).json()).toEqual({ items: [] });
});
