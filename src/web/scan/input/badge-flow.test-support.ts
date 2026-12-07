import { vi } from 'vitest';
import { createScanApi } from '../api/scan-api.ts';
import type { ScanApiDeps } from '../api/scan-api-support.ts';
import {
  type BadgeNotice,
  type BadgePurpose,
  type BadgeResult,
  type BadgeStep,
  openBadgeFlow,
} from './badge-flow.ts';
import { BADGE_QUIET_MS, createInputClaims } from './claim.ts';

export const CODE = 'PBR1G-SECRETREAD-123456';
export const PIN = '4821';
export const CHALLENGE = 'chal-0001';
export const origins = ['https://scan.test'];
export const problem = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
export const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
export const pinRequired = () =>
  problem(401, {
    code: 'BADGE_PIN_REQUIRED',
    title: 'PIN',
    challenge: CHALLENGE,
    expiresAt: 5_000,
  });

export interface SetupOptions {
  /** Every screen callback throws, as a broken sheet would. */
  uiThrows?: boolean;
  /** The sheet keeps the flow open on a wrong PIN. */
  retryPin?: boolean;
  /** Server clock minus device clock. */
  serverOffset?: number;
  scope?: ScanApiDeps['scope'];
  refreshConfig?: () => Promise<void>;
}

export function setup(
  handler: (url: string, body: unknown) => Response | Promise<Response>,
  opts: SetupOptions = {},
) {
  const calls: {
    url: string;
    body: unknown;
    method: string;
    headers: Record<string, string>;
    cache?: string;
  }[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({
      url,
      body,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      ...(init.cache ? { cache: init.cache } : {}),
    });
    return handler(url, body);
  });
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
    refreshConfig: opts.refreshConfig ?? (async () => {}),
    ...(opts.scope ? { scope: opts.scope } : {}),
  });
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const clock = {
    now: () => 1_000,
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms, live: true }) - 1,
    clearTimeout: (h: unknown) => {
      const t = timers[h as number];
      if (t) t.live = false;
    },
  };
  const claims = createInputClaims({
    origins,
    clock,
    ids: { id: () => `salt-${timers.length}-${Math.random()}` },
  });
  const steps: BadgeStep[] = [];
  /** The PIN deadlines the flow passed with `step('pin')`. */
  const untils: number[] = [];
  /** The deadlines passed with the override summary. */
  const summaryUntils: (number | undefined)[] = [];
  const results: BadgeResult[] = [];
  const notices: BadgeNotice[] = [];
  const boom = () => {
    throw new Error('screen failed');
  };
  const open = (purpose: BadgePurpose) =>
    openBadgeFlow(
      { api, claims, clock, serverNow: () => clock.now() + (opts.serverOffset ?? 0) },
      purpose,
      {
        step: opts.uiThrows
          ? boom
          : (s, _summary, until) => {
              steps.push(s);
              if (_summary) summaryUntils.push(until);
              if (until !== undefined) untils.push(until);
            },
        result: opts.uiThrows ? boom : (r) => void results.push(r),
        notice: opts.uiThrows ? boom : (n) => void notices.push(n),
        ...(opts.retryPin ? { retryPin: true } : {}),
      },
    );
  const present = (code = CODE) => claims.route({ method: 'wedge', code });
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  /** Fires the live timer with this delay, the way the clock would. */
  const fire = (ms?: number) => {
    const t = timers.find((x) => x.live && (ms === undefined || x.ms === ms));
    t?.fn();
    return t;
  };
  /** The flow's own timers: the claims' quiet window is not one of them. */
  const liveTimers = () => timers.filter((x) => x.live && x.ms !== BADGE_QUIET_MS).length;
  return {
    calls,
    claims,
    steps,
    untils,
    summaryUntils,
    results,
    notices,
    open,
    present,
    flush,
    fire,
    liveTimers,
    timers,
  };
}

export type Setup = ReturnType<typeof setup>;
