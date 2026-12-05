/**
 * False when a missing-record policy (flag or void) could never fire: an http-json list without a
 * deleted flag only shows records that still exist, and a webhook event is checked one record at a time.
 */
export function onMissingWorks(
  connectorType: string,
  config: Record<string, unknown>,
  mode: string,
): boolean {
  if (connectorType !== 'http-json' || mode === 'webhook') return true;
  const list = config.list;
  if (!list || typeof list !== 'object') return true;
  return Boolean((list as { deletedPointer?: unknown }).deletedPointer);
}
