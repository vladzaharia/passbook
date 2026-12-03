import { WorkerEntrypoint } from 'cloudflare:workers';
import { matchTrace } from './match.ts';
import type { AlertsEnv, AlertsHealth, AlertsRpc } from './types.ts';

export { AlertState } from './state.ts';

const DAY = 86_400_000;
// Last day a producer's heartbeat was sent from this isolate, so a quiet producer costs no object call.
const beatDay = new Map<string, number>();

const stateOf = (env: AlertsEnv) => env.STATE.getByName('alerts');

export default {
  /** Tail consumer for the main Worker and both auxiliary Workers. Never reads `event` (the request). */
  async tail(events: TraceItem[], env: AlertsEnv): Promise<void> {
    const hits = matchTrace(events);
    const day = Math.floor(Date.now() / DAY);
    const beats = [...new Set(events.map((e) => e.scriptName ?? 'unknown'))].filter(
      (w) => beatDay.get(w) !== day,
    );
    if (hits.length === 0 && beats.length === 0) return;
    await stateOf(env).ingest(hits, beats);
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
