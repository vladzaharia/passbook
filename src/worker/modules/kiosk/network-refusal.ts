import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import type { KioskRef } from './repo-status-feed.ts';
import { kioskNetworkRefused, NETWORK_REFUSED_EVERY_MS } from './status-events.ts';

const MEMORY_MAX = 500;
/** The kiosk each refusal was for: the gate only throws, the middleware reads this afterwards. */
const refused = new WeakMap<object, KioskRef>();
/** Per isolate: when each kiosk's claim was last tried. The conditional UPDATE is the cross-isolate dedupe. */
const lastTried = new Map<string, number>();

export const resetRefusalMemory = () => lastTried.clear();

/** Tags the gate's refusal with its kiosk; writes nothing. */
export function markNetworkRefusal<E extends object>(error: E, kiosk: KioskRef): E {
  refused.set(error, kiosk);
  return error;
}

/** Outside the guard: a refusal tagged by the gate claims its hourly event, off the request path. */
export function noteNetworkRefusal(ctx: ServiceContext, error: unknown): void {
  const kiosk = typeof error === 'object' && error !== null ? refused.get(error) : undefined;
  if (!kiosk) return;
  const now = ctx.clock.now();
  const last = lastTried.get(kiosk.scannerId);
  if (last !== undefined && now - last < NETWORK_REFUSED_EVERY_MS) return;
  lastTried.delete(kiosk.scannerId);
  lastTried.set(kiosk.scannerId, now);
  if (lastTried.size > MEMORY_MAX) lastTried.delete(lastTried.keys().next().value as string);
  // A claim that failed to write is forgotten, so the next refusal tries again.
  ctx.waitUntil(
    kioskNetworkRefused(ctx, kiosk).then((claimed) => {
      if (!claimed && lastTried.get(kiosk.scannerId) === now) lastTried.delete(kiosk.scannerId);
    }),
  );
}

/** For a caller holding the request context: builds the service context only for a tagged refusal. */
export function noteRefusalOf(c: Parameters<typeof serviceContext>[0], error: unknown): void {
  if (typeof error === 'object' && error !== null && refused.has(error)) {
    noteNetworkRefusal(serviceContext(c), error);
  }
}

/** Wraps the scan guard: a refusal passes through unchanged after its event is queued. */
export const withKioskRefusal =
  (guard: MiddlewareHandler<AppBindings>): MiddlewareHandler<AppBindings> =>
  async (c, next) => {
    try {
      return await guard(c, next);
    } catch (error) {
      noteRefusalOf(c, error);
      throw error;
    }
  };
