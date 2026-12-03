import { WorkerEntrypoint } from 'cloudflare:workers';
import { matchTrace } from './match.ts';
import type { AlertsEnv, AlertsHealth, AlertsRpc, Hit } from './types.ts';

export { AlertState } from './state.ts';

const DAY = 86_400_000;
// Last day a producer's heartbeat was sent from this isolate, so a quiet producer costs no object call.
const beatDay = new Map<string, number>();

const stateOf = (env: AlertsEnv) => env.STATE.getByName('alerts');

const FLUSH_MS = 5000;
// Matched hits wait here a few seconds, so a crash storm is a handful of object calls, not one per line.
let pending = new Map<string, Hit>();
let lastFlush = 0;
let flushQueued = false;

function buffer(hits: readonly Hit[]): void {
  for (const h of hits) {
    const key = `${h.code}|${h.worker}`;
    const have = pending.get(key);
    if (have) {
      have.n = (have.n ?? 1) + (h.n ?? 1);
      have.at = Math.max(have.at, h.at);
    } else pending.set(key, { ...h });
  }
}

async function flush(env: AlertsEnv, beats: string[]): Promise<void> {
  const hits = [...pending.values()];
  pending = new Map();
  lastFlush = Date.now();
  if (hits.length === 0 && beats.length === 0) return;
  await stateOf(env).ingest(hits, beats);
}

export default {
  /** Tail consumer for the main Worker and both auxiliary Workers. Never reads `event` (the request). */
  async tail(events: TraceItem[], env: AlertsEnv, ctx: ExecutionContext): Promise<void> {
    buffer(matchTrace(events));
    const day = Math.floor(Date.now() / DAY);
    const beats = [...new Set(events.map((e) => e.scriptName ?? 'unknown'))].filter(
      (w) => beatDay.get(w) !== day,
    );
    const wait = lastFlush + FLUSH_MS - Date.now();
    if (pending.size === 0 && beats.length === 0) return;
    if (wait > 0 && beats.length === 0) {
      if (!flushQueued) {
        flushQueued = true;
        ctx.waitUntil(
          new Promise<void>((resolve) => setTimeout(resolve, wait)).then(() => {
            flushQueued = false;
            return flush(env, []);
          }),
        );
      }
      return;
    }
    await flush(env, beats);
    for (const w of beats) beatDay.set(w, day);
  },

  async scheduled(controller: ScheduledController, env: AlertsEnv): Promise<void> {
    await stateOf(env).digest(controller.scheduledTime);
  },
} satisfies ExportedHandler<AlertsEnv>;

/** RPC for the main Worker. Keep these two methods stable: the previous main Worker must keep working. */
export class Alerts extends WorkerEntrypoint<AlertsEnv> implements AlertsRpc {
  async setRecipients(emails: string[]): Promise<void> {
    await stateOf(this.env).setRecipients(emails);
  }

  health(): Promise<AlertsHealth> {
    return Promise.resolve(stateOf(this.env).health());
  }
}
