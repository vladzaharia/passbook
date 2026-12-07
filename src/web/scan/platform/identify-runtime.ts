import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { loadMode, modeKey, saveMode } from '../machine/mode-store.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanStore } from '../machine/store.ts';
import { createNoteQueue } from '../offline/note-queue.ts';
import type { KeyValue } from '../offline/wipe.ts';
import { scanId } from './id.ts';

/** Look up's wiring: the remembered mode, the session's permission and the offline answers. */
export function connectIdentify(a: {
  store: ScanStore;
  api: ScanApi;
  session: () => ScanSession;
  meta: KeyValue;
  clock: ClockPort;
}) {
  const notes = createNoteQueue({
    store: a.meta,
    api: a.api,
    clock: a.clock,
    ids: { id: scanId },
  });
  const { store } = a;
  const keyOf = (s: ScanSession) => modeKey(s.scanner?.id ?? 'admin', s.staff?.id);
  let staffId = a.session().staff?.id ?? null;
  const access = (s: ScanSession) =>
    store.dispatch({
      type: 'identify.access',
      access: s.identify ?? null,
      stored: loadMode(keyOf(s)),
    });
  const api = {
    notes,
    deps: {
      identify: (
        body: Parameters<ScanApi['identify']>[0],
        call?: Parameters<ScanApi['identify']>[1],
      ) => a.api.identify(body, call),
      mode: {
        persist: (mode: Parameters<typeof saveMode>[1]) => saveMode(keyOf(a.session()), mode),
      },
    },
    /** The session loaded or changed: its permission, and a staff switch starts over. */
    update(next: ScanSession) {
      const nextStaff = next.staff?.id ?? null;
      if (nextStaff !== staffId) {
        saveMode(keyOf(a.session()), null);
        store.dispatch({ type: 'identify.reset' });
        staffId = nextStaff;
      }
      access(next);
      void notes.flush();
    },
    online: () => void notes.flush(),
  };
  api.update(a.session());
  return api;
}
