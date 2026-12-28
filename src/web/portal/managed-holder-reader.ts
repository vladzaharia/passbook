import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { SHARED_SUN_CAPTURE } from '@/shared/contracts/shared-sun-capture.ts';
import { createSharedCapture, type SharedCapture } from '../scan/input/shared-sun-capture.ts';
import { connectPageBridge, type PageBridgeReader } from '../scan/platform/page-bridge.ts';

const absent = () => () => undefined;
const unavailable = () => false;

// The account page cannot arm an ordinary scanner. Only a managed holder app can supply the
// private handover capability, and only while the selected Test card dialog is on screen.
export function useManagedHolderReader(enabled: boolean, userId: string, passId: string) {
  const scope = JSON.stringify([userId, passId]);
  const [current, setReader] = useState<{ scope: string; reader: SharedCapture }>();
  const reader = current?.scope === scope ? current.reader : undefined;
  useLayoutEffect(() => {
    if (!enabled) return;
    const page = connectPageBridge();
    if (!page) return;
    let active = true;
    const capture = createSharedCapture({
      owns: () => page.owner(owner),
      eligible: () => active && page.version() === 2,
      send: page.send,
      suspend: () => page.send({ op: 'stop' }),
      resume: () => {},
    });
    const owner: PageBridgeReader = {
      features: () => [SHARED_SUN_CAPTURE],
      hello: capture.reset,
      state(message, newSession) {
        if (newSession) capture.reset();
        if (message.event === 'ready' || Array.isArray(message.features))
          capture.update(page.version(), Array.isArray(message.features) ? message.features : []);
      },
      event(message) {
        if (capture.event(message)) return true;
        if (message.event === 'scan' || message.event === 'readerCard') {
          capture.stop();
          return true;
        }
        return false;
      },
      yieldTag: capture.stop,
      resume: () => {},
      end: capture.reset,
    };
    const detach = page.attach(owner);
    setReader({ scope, reader: capture });
    return () => {
      active = false;
      capture.reset();
      detach();
      setReader(undefined);
    };
  }, [enabled, scope]);
  const available = useSyncExternalStore(
    reader?.subscribe ?? absent,
    reader?.available ?? unavailable,
  );
  return enabled && available ? reader : undefined;
}
