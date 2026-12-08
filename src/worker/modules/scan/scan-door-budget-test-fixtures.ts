import { countD1 } from '../../../../test/helpers/index.ts';
import {
  CHECK_IN,
  kit,
  sessionWithDevice,
  setupScanningAuthorityFixture,
} from './scanning-authority-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

export type Headers = Record<string, string>;
export interface Measure {
  trips: number;
  stmts: number;
  waitTrips: number;
}

export async function setupDoorBudget() {
  await setupScanningAuthorityFixture();
  const templateId = await kit.scanTemplate('Door budget', { actions: [CHECK_IN] });
  const event = await kit.event({ templateIds: [templateId] });
  const session = await sessionWithDevice({ eventId: event.id }, 'phone');
  const free = await kit.scanner({ templateIds: [templateId] });
  return { templateId, sessionHeaders: session.headers, freeHeaders: free.headers };
}

/** Awaited response-path work vs waitUntil work: the fixture supplies an executionCtx. */
export async function measure(run: (ec: ExecutionContext) => Promise<Response>): Promise<Measure> {
  const original = kit.env.DB;
  const counted = countD1(original);
  Object.assign(kit.env, { DB: counted.db });
  const waits: Promise<unknown>[] = [];
  const ec = {
    waitUntil: (p: Promise<unknown>) => void waits.push(p),
    passThroughOnException() {},
  } as unknown as ExecutionContext;
  try {
    const res = await run(ec);
    await res.clone().text();
    const atResponse = counted.tripLog().length;
    const stmts = counted
      .tripLog()
      .slice(0, atResponse)
      .reduce((n, t) => n + t.length, 0);
    await Promise.allSettled(waits);
    return { trips: atResponse, stmts, waitTrips: counted.tripLog().length - atResponse };
  } finally {
    Object.assign(kit.env, { DB: original });
  }
}

export const checkIn = (h: Headers, pass: Parameters<typeof codeOf>[0]) => (ec: ExecutionContext) =>
  kit.post(
    h,
    '/actions',
    { idempotencyKey: key(), input: codeOf(pass), clientTs: kit.clock.now(), actionId: 'auto' },
    ec,
  );

/** The check-in a lookup row's tap sends: the pass id, no code. */
export const checkInById = (h: Headers, passId: string) => (ec: ExecutionContext) =>
  kit.post(
    h,
    '/actions',
    {
      idempotencyKey: key(),
      input: { passId, method: 'manual' },
      clientTs: kit.clock.now(),
      actionId: 'auto',
    },
    ec,
  );

export const lookup = (h: Headers, q: string) => (ec: ExecutionContext) =>
  kit.post(h, '/lookup', { q }, ec);

export const resolve = (h: Headers, pass: Parameters<typeof codeOf>[0]) => (ec: ExecutionContext) =>
  kit.post(
    h,
    '/resolve',
    { idempotencyKey: key(), input: codeOf(pass), clientTs: kit.clock.now() },
    ec,
  );

/** A code typed by hand into the resolve, as a QuadCode is. */
export const resolveTyped = (h: Headers, code: string) => (ec: ExecutionContext) =>
  kit.post(
    h,
    '/resolve',
    { idempotencyKey: key(), input: { code, method: 'manual' }, clientTs: kit.clock.now() },
    ec,
  );

/** A code typed by hand into the check-in. */
export const checkInTyped = (h: Headers, code: string) => (ec: ExecutionContext) =>
  kit.post(
    h,
    '/actions',
    {
      idempotencyKey: key(),
      input: { code, method: 'manual' },
      clientTs: kit.clock.now(),
      actionId: 'auto',
    },
    ec,
  );

export { kit };
