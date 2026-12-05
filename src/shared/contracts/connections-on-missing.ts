/**
 * False when a missing-record policy (flag or void) could never fire: an http-json list without a
 * deleted flag only shows records that still exist, and a webhook or hybrid event is checked one record at a time.
 */
export function onMissingWorks(
  connectorType: string,
  config: Record<string, unknown>,
  mode: string,
): boolean {
  if (connectorType !== 'http-json' || mode === 'webhook' || mode === 'hybrid') return true;
  const list = config.list;
  if (!list || typeof list !== 'object') return true;
  const { deletedPointer, listing, incremental } = list as Record<string, unknown>;
  return Boolean(deletedPointer) || (listing !== 'feed' && !incremental);
}
