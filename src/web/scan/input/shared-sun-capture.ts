import {
  type PresentationIntent,
  PresentationIntentSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import {
  SHARED_SUN_CAPTURE,
  SharedCaptureCommandSchema,
  SharedCaptureEventSchema,
} from '../../../shared/contracts/shared-sun-capture.ts';
import type { SharedReaderEnvelope } from '../../../shared/contracts/shared-sun-presentation.ts';
import { scanId } from '../platform/id.ts';

interface CaptureHost {
  owns(): boolean;
  eligible(): boolean;
  send(command: object): void;
  suspend(): void;
  resume(): void;
}

const unavailable = () => new Error('Private reader unavailable.');

/** Neither a negotiated feature nor a reader event can initiate a capture. Only an armed intent can. */
export function createSharedCapture(host: CaptureHost) {
  const listeners = new Set<() => void>();
  let qualified = false;
  let cancelling: string | undefined;
  let active:
    | {
        id: string;
        finish: (sealed?: SharedReaderEnvelope, ended?: boolean) => void;
      }
    | undefined;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const available = () => !cancelling && qualified && host.owns() && host.eligible();
  const stop = () => active?.finish();
  return {
    available,
    pending: () => !!active || !!cancelling,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      qualified = false;
      stop();
      cancelling = undefined;
      notify();
    },
    update(version: number, features: readonly string[]) {
      qualified = version === 2 && features.includes(SHARED_SUN_CAPTURE);
      if (!available()) stop();
      notify();
    },
    stop,
    event(message: Record<string, unknown>) {
      if (message.event !== SHARED_SUN_CAPTURE && message.event !== 'sharedSunCancelled')
        return false;
      if (cancelling && message.id === cancelling) {
        const reply = SharedCaptureEventSchema.safeParse(message);
        // Native emits one terminal event. A sealed result can race cancellation.
        if (reply.success) {
          cancelling = undefined;
          if (available()) host.resume();
          notify();
        }
        return true;
      }
      if (!active || message.id !== active.id) return true;
      const event = SharedCaptureEventSchema.safeParse(message);
      if (!event.success) active.finish();
      else if (event.data.event === 'sharedSunCancelled') active.finish(undefined, true);
      else active.finish(event.data.sealed, true);
      return true;
    },
    capture(intent: PresentationIntent, signal: AbortSignal) {
      const now = Date.now();
      const checked = PresentationIntentSchema.strict().safeParse(intent);
      if (
        !checked.success ||
        !available() ||
        active ||
        signal.aborted ||
        document.hidden ||
        intent.expiresAt <= now ||
        intent.expiresAt - now > 300_000
      )
        return Promise.reject(unavailable());
      const id = scanId();
      return new Promise<SharedReaderEnvelope>((resolve, reject) => {
        const abort = () => active?.finish();
        const hidden = () => {
          if (document.hidden) abort();
        };
        const timer = setTimeout(abort, Math.min(30_000, intent.expiresAt - now));
        active = {
          id,
          finish(sealed, ended) {
            if (active?.id !== id) return;
            active = undefined;
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            document.removeEventListener('visibilitychange', hidden);
            window.removeEventListener('pagehide', abort);
            window.removeEventListener('offline', abort);
            if (
              sealed &&
              !signal.aborted &&
              !document.hidden &&
              Date.now() < intent.expiresAt &&
              available()
            )
              resolve(sealed);
            else {
              if (!ended) {
                cancelling = id;
                host.send({ version: 2, op: 'sharedSunCancel', id });
              }
              reject(unavailable());
            }
            if (available()) host.resume();
            notify();
          },
        };
        signal.addEventListener('abort', abort, { once: true });
        document.addEventListener('visibilitychange', hidden);
        window.addEventListener('pagehide', abort);
        window.addEventListener('offline', abort);
        host.suspend();
        if (active?.id === id)
          host.send(
            SharedCaptureCommandSchema.parse({
              version: 2,
              op: SHARED_SUN_CAPTURE,
              id,
              intent: checked.data,
            }),
          );
      });
    },
  };
}

export type SharedCapture = ReturnType<typeof createSharedCapture>;
