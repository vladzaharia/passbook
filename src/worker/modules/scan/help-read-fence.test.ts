import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { beforeRun } from './help-race-test-fixtures.ts';
import {
  body,
  kit,
  makeHelpSession,
  type Req,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { RACE_HELP_READ } from './repo-help-read.ts';

beforeAll(setupActionFixture);

type Session = Awaited<ReturnType<typeof makeHelpSession>>;
const MUTATIONS: [string, (s: Session, orgId: string) => Promise<unknown>][] = [
  [
    'a revoked scanner',
    (s) => run(kit.env.DB, 'UPDATE scanners SET revoked_at = 5 WHERE id = ?', [s.first.id]),
  ],
  [
    'a suspended org',
    (_s, orgId) => run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [orgId]),
  ],
  [
    'a disabled bound staff member',
    (s) => run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = 5 WHERE id = ?', [s.staff.id]),
  ],
];

describe('help reads re-check the actor in their own statement', () => {
  for (const [name, mutate] of MUTATIONS) {
    it(`${name} between the guard and the read gets nothing`, async () => {
      const org = await makeOrg(kit.fx);
      const s = await makeHelpSession({ staffRole: 'desk', orgId: org.id });
      const mine = await raised(s.first.headers);
      const get = (path: string) => kit.get(s.first.headers, path);
      // Warm: both routes answer while the actor holds.
      expect((await get(`/help/${mine.id}`)).status).toBe(200);
      expect((await body<{ items: Req[] }>(await get('/help?mine=1'))).items).toHaveLength(1);

      const one = await beforeRun(
        kit.env,
        RACE_HELP_READ,
        () => mutate(s, org.id),
        () => get(`/help/${mine.id}`),
      );
      expect(one.fired).toBe(true);
      expect(one.result.status).toBeGreaterThanOrEqual(400);

      // The very next request is refused or empty too. A disabled staff member only unsigns the
      // device, which still reads its own requests (as `help-read.test.ts` pins), so that case is the in-statement one above.
      if (name.includes('staff')) return;
      const list = await get('/help?mine=1');
      if (list.status === 200) expect((await body<{ items: Req[] }>(list)).items).toEqual([]);
      else expect(list.status).toBeGreaterThanOrEqual(400);
    });

    it(`${name} between the guard and the list gets nothing`, async () => {
      const org = await makeOrg(kit.fx);
      const s = await makeHelpSession({ staffRole: 'desk', orgId: org.id });
      await raised(s.first.headers);
      const get = (path: string) => kit.get(s.first.headers, path);
      expect((await body<{ items: Req[] }>(await get('/help?mine=1'))).items).toHaveLength(1);
      const { result, fired } = await beforeRun(
        kit.env,
        RACE_HELP_READ,
        () => mutate(s, org.id),
        () => get('/help?mine=1'),
      );
      expect(fired).toBe(true);
      if (result.status === 200) expect((await body<{ items: Req[] }>(result)).items).toEqual([]);
      else expect(result.status).toBeGreaterThanOrEqual(400);
    });
  }
});
