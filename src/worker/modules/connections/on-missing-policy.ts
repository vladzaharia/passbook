import { onMissingWorks } from '../../../shared/contracts/connections-on-missing.ts';
import type { AnyConnector } from '../../connectors/types.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ConnectionRow } from './repo.ts';

type OnMissing = 'keep' | 'flag' | 'void';

/** The policy a connection acts on: `keep` where a removal could never be seen. */
export function effectiveOnMissing(
  conn: Pick<ConnectionRow, 'connectorType' | 'config' | 'mode' | 'onMissing'>,
): OnMissing {
  return onMissingWorks(conn.connectorType, conn.config, conn.mode) ? conn.onMissing : 'keep';
}

/** Refuses flag or void where the source can never report a removal. */
export function assertOnMissing(
  def: Pick<AnyConnector, 'type'>,
  config: Record<string, unknown>,
  mode: string,
  onMissing: OnMissing,
): void {
  if (onMissing === 'keep' || onMissingWorks(def.type, config, mode)) return;
  throw new ValidationError(
    'This list cannot tell when a record is removed. Set a Deleted flag or keep passes.',
    [{ path: 'onMissing', message: 'Needs a Deleted flag on this list.' }],
    'ON_MISSING_UNSUPPORTED',
  );
}

/** The run note for a policy the source cannot honour; the connection acts as if it kept passes. */
export function onMissingNote(
  conn: Pick<ConnectionRow, 'connectorType' | 'config' | 'mode' | 'onMissing'>,
): string | undefined {
  return effectiveOnMissing(conn) === conn.onMissing
    ? undefined
    : 'ON_MISSING_UNSUPPORTED: Removals are not checked for this list.';
}
