import { vi } from 'vitest';
import type { z } from 'zod';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import type { ScanRequest } from '../api/scan-api-support.ts';
import { createKioskApi } from './api.ts';

/** A manual clock: timers fire only when `advance` moves time, in order, with microtasks flushed between. */
export function fakeClock(start: number) {
  let t = start;
  let n = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return {
    now: () => t,
    setTimeout(fn: () => void, ms: number) {
      n += 1;
      timers.set(n, { at: t + ms, fn });
      return n;
    },
    clearTimeout(h: unknown) {
      timers.delete(h as number);
    },
    async advance(ms: number) {
      const end = t + ms;
      await flush();
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, v]) => v.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
        await flush();
      }
      t = end;
      await flush();
    },
  };
}

type Handler = (body: unknown) => unknown;
export interface Call {
  method: string;
  path: string;
  body: unknown;
  /** The call options the client passed: the abort signal and `retry`. */
  opts?: { signal?: AbortSignal; retry?: false };
}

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
    if ((schema ?? null) !== ep.response)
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
