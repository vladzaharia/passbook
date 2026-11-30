// biome-ignore-all lint: measurement harness prints a trace; run with --disableConsoleIntercept
import { beforeAll, describe, it } from 'vitest';
import { countD1 } from '../../../../test/helpers/index.ts';
import { act, kit, out, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

/** Measurement harness (not a gate): prints every D1 trip, binding call and timing of a warm door check-in. */
beforeAll(setupActionFixture);

const short = (q: string) => q.replace(/\s+/g, ' ').slice(0, 90);

function spyBindings(env: Record<string, unknown>, calls: string[]) {
  const restore: Array<() => void> = [];
  for (const name of Object.keys(env)) {
    const v = env[name] as { limit?: unknown; get?: unknown; idFromName?: unknown } | undefined;
    if (!v || typeof v !== 'object') continue;
    const kind =
      typeof v.limit === 'function'
        ? 'RL'
        : typeof v.idFromName === 'function'
          ? 'DO'
          : typeof v.get === 'function'
            ? 'KV'
            : null;
    if (!kind) continue;
    env[name] = new Proxy(v, {
      get(t, p) {
        const x = Reflect.get(t, p, t);
        if (typeof x !== 'function') return x;
        return (...a: unknown[]) => {
          calls.push(`${kind}:${name}.${String(p)}`);
          return (x as (...b: unknown[]) => unknown).apply(t, a);
        };
      },
    });
    restore.push(() => {
      env[name] = v;
    });
  }
  return () => restore.forEach((r) => r());
}

async function trace(label: string, run: (waits: Promise<unknown>[]) => Promise<Response>) {
  const original = kit.env.DB;
  const counted = countD1(original);
  const calls: string[] = [];
  Object.assign(kit.env, { DB: counted.db });
  const unspy = spyBindings(kit.env as unknown as Record<string, unknown>, calls);
  const waits: Promise<unknown>[] = [];
  const t0 = performance.now();
  const res = await run(waits);
  await res.clone().text();
  const tResp = performance.now() - t0;
  const tripsAtResponse = counted.count();
  const bindingsAtResponse = calls.length;
  await Promise.allSettled(waits);
  const tAll = performance.now() - t0;
  unspy();
  Object.assign(kit.env, { DB: original });
  const log = counted.tripLog();
  console.log(
    `\n=== ${label}: ${tripsAtResponse} D1 trips before response, ${log.length - tripsAtResponse} in waitUntil; ${bindingsAtResponse} binding calls before response, ${calls.length - bindingsAtResponse} after; resp ${tResp.toFixed(1)} ms, all ${tAll.toFixed(1)} ms`,
  );
  log.forEach((t, i) =>
    console.log(
      `${i < tripsAtResponse ? 'R' : 'W'}${i + 1} [${t.length}] ${t.map(short).join(' || ')}`,
    ),
  );
  console.log(`bindings: ${calls.join(', ')}`);
}

const ec = (waits: Promise<unknown>[]) =>
  ({
    waitUntil: (p: Promise<unknown>) => void waits.push(p),
    passThroughOnException() {},
  }) as unknown as ExecutionContext;

describe('scan speed trace', () => {
  it('door check-in, lookup, lookup then check-in', async () => {
    const s = await kit.scanner({ templateIds: [tpl] });
    await act(s.headers, codeOf(await kit.scanPass(tpl)));
    await act(s.headers, codeOf(await kit.scanPass(tpl)));
    const pass = await kit.scanPass(tpl);
    await trace('check-in (warm)', (w) =>
      kit.post(
        s.headers,
        '/actions',
        { idempotencyKey: key(), input: codeOf(pass), clientTs: kit.clock.now(), actionId: 'auto' },
        ec(w),
      ),
    );
    const p2 = await kit.scanPass(tpl);
    await trace('lookup', (w) => kit.post(s.headers, '/lookup', { q: p2.scanCode ?? '' }, ec(w)));
    const out2 = await trace('check-in after lookup', (w) =>
      kit.post(
        s.headers,
        '/actions',
        { idempotencyKey: key(), input: codeOf(p2), clientTs: kit.clock.now(), actionId: 'auto' },
        ec(w),
      ),
    );
    void out2;
    void out;
  });
});
