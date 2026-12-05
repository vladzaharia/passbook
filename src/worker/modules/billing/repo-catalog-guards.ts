import { type Check, exactlyOne } from '../../platform/authority-checks.ts';

/** The draft is still the document the caller read; its `rev` changes on every save. */
export const draftIs = (version: number, docJson: string): Check =>
  exactlyOne(
    'catalog_versions',
    { version, status: 'draft', doc_json: docJson },
    undefined,
    'config',
  );

/** No open hold on the version: a save that raced the hold's creation loses. */
export const noOpenHold = (version: number): Check => ({
  reason: 'stale',
  ok: (b) =>
    `NOT EXISTS (SELECT 1 FROM catalog_publish_holds WHERE version = ${b.bind(version)} AND cancelled_at IS NULL AND started_at IS NULL)`,
});

export const HOLD_CODES = { config: 'CATALOG_VERSION_CONFLICT', stale: 'CATALOG_PUBLISH_HELD' };
