import { beforeAll, expect } from 'vitest';
import {
  makePass,
  makeScanEvent,
  makeScanner,
  makeScanStaff,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { consoleRows } from './org-b-fence-console-rows-test-fixtures.ts';
import { fenceTable } from './org-b-fence-table-test-fixtures.ts';
import { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

// Org sign-on (R2a4b): a session scoped to org A that names a resource of org B, or names org B in
// a create call, is refused and nothing changes; each row's org A twin reaches the route.
const fence = orgBFenceKit();
const { s, st } = fence;
const theirs: Record<string, string> = {};
const mine: Record<string, string> = {};

async function seed(
  f: Awaited<ReturnType<typeof fence.setup>>,
  org: string,
  out: Record<string, string>,
) {
  out.template = s.kit.template.id;
  out.scanner = (await makeScanner(f, { orgId: org })).id;
  const staff = await makeScanStaff(f, { orgId: org });
  out.staff = staff.id;
  out.event = (await makeScanEvent(f, { orgId: org })).id;
  const pass = await makePass(f, { orgId: org, template: s.kit.template });
  out.badge = crypto.randomUUID();
  await run(
    s.kit.env.DB,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_at) VALUES (?, ?, ?, ?, 'live', ?)`,
    [out.badge, org, staff.id, pass.id, s.kit.clock.now()],
  );
  const created = await s.call('POST', '/scanning-sessions', {
    orgId: org,
    name: `S ${org.slice(0, 6)}`,
    timeZone: 'UTC',
  });
  expect(created.status, await created.clone().text()).toBe(201);
  out.session = ((await created.json()) as { id: string }).id;
  const device = await s.call('POST', `/scanning-sessions/${out.session}/devices`, {
    name: 'Door',
    surface: 'phone',
  });
  expect(device.status, await device.clone().text()).toBe(201);
  out.device = ((await device.json()) as { id: string }).id;
}

beforeAll(async () => {
  const f = await fence.setup();
  await seed(f, st.orgB, theirs);
  await seed(f, st.orgA, mine);
}, 60_000);

fenceTable(fence, 'scan console routes', consoleRows, theirs, mine);
