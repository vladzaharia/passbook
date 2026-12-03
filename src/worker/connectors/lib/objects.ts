import type { ObjectCatalog } from '../types.ts';

/** The one object of a connector that reads plain rows: always synced. */
export const RECORDS_OBJECT: ObjectCatalog = {
  records: { label: 'Records', fields: {}, required: true },
};
