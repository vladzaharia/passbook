import { vi } from 'vitest';
import type { z } from 'zod';
import { KioskConfigReadSchema, KioskConfigSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import type { ScanRequest } from '../api/scan-api-support.ts';
import { fakeClock as baseClock } from '../machine/store.test-support.ts';
import { createKioskApi } from './api.ts';

/** The shared manual clock; `advance` flushes microtasks between timers. */
export function fakeClock(start: number) {
  const clock = baseClock(start);
  return { ...clock, advance: clock.advanceAsync };
}

type Handler = (body: unknown) => unknown;
export interface Call {
  method: string;
  path: string;
  body: unknown;
  /** The call options the client passed: the abort signal and `retry`. */
  opts?: { signal?: AbortSignal; retry?: false };
}

/** Endpoints the client parses with a read form of the response schema (unknown keys dropped). */
const READ_FORMS = new Map<unknown, z.ZodType>([[KioskConfigSchema, KioskConfigReadSchema]]);

const full = (path: string) => `/scan${path}`;

/**
 * A server that answers only the kiosk allowlist: a path outside it throws, a body the endpoint's
 * schema refuses throws, and every answer is parsed by the endpoint's response schema, and a client that passes any other schema throws.
 */
export function fakeKioskServer(handlers: Record<string, Handler>) {
  const calls: Call[] = [];
  const request = (async (
    method: string,
    path: string,
    schema: z.ZodType | null,
    body?: unknown,
    opts?: Call['opts'],
  ) => {
    const url = full(path.split('?')[0] ?? path);
    const ep = KIOSK_ALLOWED_ENDPOINTS.find(
      (e) => e.method === method && new RegExp(`^${e.path.replace('{id}', '[^/]+')}$`).test(url),
    );
    if (!ep) throw new Error(`Not on the kiosk allowlist: ${method} ${url}`);
    if (ep.request && !ep.request.safeParse(body).success)
      throw new Error(`Body refused by the endpoint schema: ${method} ${url}`);
    calls.push({ method, path: url, body, opts });
    const handler = (handlers as Record<string, Handler>)[`${method} ${ep.path}`];
    if (!handler) throw new Error(`No fake for ${method} ${ep.path}`);
    const data = await handler(body);
    // The client must parse with the endpoint's own schema, and the answer is parsed by that one.
    const read = READ_FORMS.get(ep.response);
    if ((schema ?? null) !== ep.response && (schema ?? null) !== (read ?? null))
      throw new Error(`Client schema is not the endpoint's: ${method} ${url}`);
    return ep.response ? ep.response.parse(data) : undefined;
  }) as ScanRequest;
  const session = () => ({ staff: { name: 'Dana', role: 'desk' }, expiresAt: 5_120_000 });
  const staff = {
    staffSignIn: vi.fn(async (_body: unknown): Promise<unknown> => session()),
    staffSignOut: vi.fn(async (): Promise<unknown> => ({ staff: null, expiresAt: null })),
    staffBadge: vi.fn(async (_body: unknown): Promise<unknown> => session()),
  };
  handlers = {
    'POST /scan/staff': (body) => staff.staffSignIn(body),
    'DELETE /scan/staff': () => staff.staffSignOut(),
    'POST /scan/staff/badge': (body) => staff.staffBadge(body),
    'POST /scan/staff/badge/pin': (body) => staff.staffBadge(body),
    ...handlers,
  };
  const api = createKioskApi({ request } as never);
  return {
    api,
    request,
    calls,
    staff,
    called: (m: string, p: string) => calls.filter((c) => c.method === m && c.path === p),
  };
}
