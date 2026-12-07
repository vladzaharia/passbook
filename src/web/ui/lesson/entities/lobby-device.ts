import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { type KioskStatus, KioskStatusSchema } from '../../../../shared/contracts/scan-kiosk.ts';
import { kioskKeys } from '../../../admin/scanning/kiosk/kiosk-api.ts';
import { api } from '../../../lib/api.ts';
import type { EntityAdapter, EntityScope } from '../adapter.ts';
import type { Row } from '../evaluate.ts';

/** How often, and how many times, a refresh asks again while the screen has not caught up with a Pause or Resume. */
export const LAG_WAIT_MS = 2_000;
export const LAG_TRIES = 3;

const ROOT = ['admin', 'scanning', 'kiosk'] as const;

type Target = { sessionId: string; deviceId: string };

const lessonKey = (scope: EntityScope) => ['lesson', 'entity', 'lobby-device', scope.orgId];

/** A status query key of the device page: `[admin, scanning, kiosk, sessionId, deviceId, status]`. */
function targetOf(key: QueryKey): Target | null {
  const [, , , sessionId, deviceId, last] = key;
  if (last !== 'status' || typeof sessionId !== 'string' || typeof deviceId !== 'string') {
    return null;
  }
  return { sessionId, deviceId };
}

const rowOf = ({ sessionId, deviceId }: Target, status: KioskStatus): Row => ({
  id: deviceId,
  sessionId,
  screen: status.screen,
  at: status.at,
});

/** The row with the newer report wins; a row never reported loses. */
function freshest(rows: readonly Row[]): Row[] {
  const byId = new Map<unknown, Row>();
  for (const r of rows) {
    const seen = byId.get(r.id);
    if (!seen || Number(r.at ?? 0) >= Number(seen.at ?? 0)) byId.set(r.id, r);
  }
  return [...byId.values()];
}

function pageTargets(qc: QueryClient): Target[] {
  return qc.getQueriesData<KioskStatus>({ queryKey: ROOT }).flatMap(([key]) => targetOf(key) ?? []);
}

/** Whether the screen already agrees with what the admin last asked for. */
function caughtUp(qc: QueryClient, t: Target, status: KioskStatus): boolean {
  const intent = qc.getQueryData<{ paused: boolean }>(kioskKeys.intent(t.sessionId, t.deviceId));
  return !intent || intent.paused === (status.screen === 'paused');
}

export interface LobbyAdapterDeps {
  sleep?: (ms: number) => Promise<void>;
}

/**
 * The Lobby device the page shows: its id and the `screen` it last reported (`home`, `paused`,
 * `welcome`...). The page's own polled status counts at once; a refresh asks the server and, while the
 * screen lags behind a Pause or Resume the admin just pressed, asks again a few times, because the
 * screen only changes at the device's next check-in.
 */
export function createLobbyDeviceAdapter(deps: LobbyAdapterDeps = {}): EntityAdapter {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetchStatus = (t: Target, signal?: AbortSignal) =>
    api.get(
      `/api/v1/scanning-sessions/${t.sessionId}/devices/${t.deviceId}/kiosk-status`,
      KioskStatusSchema,
      { signal },
    );
  return {
    roots: [ROOT],
    read(qc, scope) {
      const fromPage = qc.getQueriesData<KioskStatus>({ queryKey: ROOT }).flatMap(([key, data]) => {
        const t = targetOf(key);
        return t && data ? [rowOf(t, data)] : [];
      });
      const kept = qc.getQueryData<readonly Row[]>(lessonKey(scope)) ?? [];
      return freshest([...fromPage, ...kept]);
    },
    async refresh(qc, scope) {
      const rows: Row[] = [];
      for (const t of pageTargets(qc)) {
        let status = await fetchStatus(t);
        for (let i = 1; i < LAG_TRIES && !caughtUp(qc, t, status); i++) {
          await sleep(LAG_WAIT_MS);
          status = await fetchStatus(t);
        }
        rows.push(rowOf(t, status));
      }
      qc.setQueryData(lessonKey(scope), rows);
      return rows;
    },
  };
}

export const adapter = createLobbyDeviceAdapter();
