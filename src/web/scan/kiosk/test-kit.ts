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

const full = (path: string) =>
  path === '' ? '/scan' : path.startsWith('/staff') ? path : `/scan${path}`;

/**
 * A server that answers only the kiosk allowlist: a path outside it throws, a body the endpoint's
 * schema refuses throws, and every answer is parsed by the endpoint's response schema.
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
    const handler = handlers[`${method} ${ep.path}`];
    if (!handler) throw new Error(`No fake for ${method} ${ep.path}`);
    const data = await handler(body);
    return schema ? schema.parse(data) : undefined;
  }) as ScanRequest;
  const staff = {
    staffSignIn: vi.fn(),
    staffSignOut: vi.fn(async () => undefined),
    staffNewPin: vi.fn(),
  };
  const listed = (method: string, path: string) => {
    if (!KIOSK_ALLOWED_ENDPOINTS.some((e) => e.method === method && e.path === path))
      throw new Error(`Not on the kiosk allowlist: ${method} ${path}`);
    calls.push({ method, path, body: undefined });
  };
  const api = createKioskApi({
    request,
    staffSignIn: (body: unknown) => {
      listed('POST', '/scan/staff');
      return staff.staffSignIn(body);
    },
    staffSignOut: () => {
      listed('DELETE', '/scan/staff');
      return staff.staffSignOut();
    },
    staffNewPin: staff.staffNewPin,
  } as never);
  return {
    api,
    calls,
    staff,
    called: (m: string, p: string) => calls.filter((c) => c.method === m && c.path === p),
  };
}
