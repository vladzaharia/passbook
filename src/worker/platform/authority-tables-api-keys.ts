import type { Edge, TableScope } from './authority-tables.ts';

const edge = (column: string, parent: string): Edge => ({ column, parent, key: 'id' });

/** A key's bindings, each written once with the key; their migrations' triggers refuse any later change. */
export const API_KEY_BINDING_TABLES: Readonly<Record<string, TableScope>> = {
  // Written once with its key (`createKey`); the migration's triggers refuse any later change.
  api_key_terminals: {
    org: null,
    edges: [edge('key_id', 'api_keys'), edge('scanner_id', 'scanners')],
  },
  // The connection a Zapier key is bound to, written once with the key (migration 0450 refuses any later change).
  api_key_connections: {
    org: null,
    edges: [edge('key_id', 'api_keys'), edge('connection_id', 'connections')],
  },
  // The one keyset a station key programs on, written once with the key (migration 0534 refuses any later change).
  api_key_keysets: {
    org: null,
    edges: [edge('key_id', 'api_keys'), edge('keyset_id', 'nfc_tag_keysets')],
  },
  // Template and pass-style restrictions, written once with the key (migration 0142 refuses any later change).
  api_key_resources: { org: null, edges: [edge('key_id', 'api_keys')] },
};
