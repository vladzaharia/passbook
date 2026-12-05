import { formatCount } from '../../lib/format.ts';
import type { Lifecycle } from './lifecycle-fields.tsx';

/** One sentence per connector error code (see ConnectorErrorCode in the worker). */
const ERROR_MESSAGE: Record<string, string> = {
  AUTH: 'The source rejected the credentials. Replace them.',
  FORBIDDEN: 'The credentials lack access to this data.',
  RATE_LIMITED: 'The source is rate limiting requests. Retries are automatic.',
  UPSTREAM:
    'The source returned an error. Retries are automatic. Check the source URL in Configuration.',
  TIMEOUT: 'The source did not respond in time. Check the source URL in Configuration.',
  INVALID_PAYLOAD: 'The source returned data that does not match the mapping.',
  NO_KEY: 'The connection has no live key. Make one on the Zaps tab.',
  CONFIG: 'The connection configuration is invalid. Check Configuration.',
  CONNECTION_VOID_HOLD: 'The run was held: it would have voided too many passes.',
  RECORD_ERRORS: 'Some rows failed. Fix them in the source; the next sync retries them.',
};

export function errorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return ERROR_MESSAGE[code] ?? 'The source reported an unknown error.';
}

export const MODE_LABEL: Record<Lifecycle['mode'], string> = {
  poll: 'Poll',
  webhook: 'Webhook',
  hybrid: 'Hybrid',
  manual: 'Manual',
  snapshot: 'Snapshot',
};

export function modeLabel(mode: string): string {
  return (MODE_LABEL as Record<string, string>)[mode] ?? mode;
}

export const HEALTH_FILTERS = [
  ['healthy', 'Healthy'],
  ['degraded', 'Degraded'],
  ['failing', 'Failing'],
  ['paused', 'Paused'],
  ['disabled', 'Disabled'],
  ['unknown', 'Unknown'],
] as const;

/** "Connector · Mode", without repeating a word the connector's name already says. */
export function sourceLine(connector: string, mode: string): string {
  const label = modeLabel(mode);
  return connector.toLowerCase().includes(label.toLowerCase())
    ? connector
    : `${connector} · ${label}`;
}

/** A run a newer one replaced is neutral, not a failure. */
export const isReplaced = (run: { errorCode?: string | null }): boolean =>
  run.errorCode === 'SUPERSEDED';

export const outcomeLabel = (run: { errorCode?: string | null }, label: string): string =>
  isReplaced(run) ? 'Replaced by a newer run' : label;

/** "Sync held: 312 of 1,040 passes would be voided". */
export const heldText = (hold: { planned: number; live: number }): string =>
  `Sync held: ${formatCount(hold.planned)} of ${formatCount(Math.max(hold.live, hold.planned))} ${hold.planned === 1 ? 'pass' : 'passes'} would be voided`;

/** The passes list on the passes this connection's sync voided. */
export const voidedByLink = (connectionId: string) => ({
  connectionId,
  voidedBy: 'connection' as const,
  status: 'voided' as const,
});
