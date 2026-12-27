import type { Edge, TableScope } from './authority-tables.ts';

const edge = (column: string, parent: string): Edge => ({ column, parent, key: 'id' });

/** NFC tag types, keys, programming, writes and jobs; each is held to one org and mode by its parent or its triggers. */
export const NFC_TABLES: Readonly<Record<string, TableScope>> = {
  nfc_tag_types: { org: 'org_id' },
  tag_record_trust: { org: 'org_id', mode: 'mode' },
  scan_tag_imports: { org: 'org_id', mode: 'mode' },
  scan_tag_seal_keys: { org: 'org_id', mode: 'mode' },
  tag_record_write_holds: { org: 'org_id', mode: 'mode' },
  tag_record_activations: { org: 'org_id', mode: 'mode' },
  tag_record_exposures: { org: 'org_id', mode: 'mode' },
  tag_record_issues: { org: 'org_id', mode: 'mode' },
  tag_record_catalogs: { org: 'org_id', mode: 'mode' },
  nfc_tag_type_templates: {
    org: null,
    edges: [edge('type_id', 'nfc_tag_types'), edge('template_id', 'templates')],
  },
  // Secure tag keys (0129): keys and per-tag counters hang off a keyset or tag; triggers hold them to one org and mode.
  nfc_tag_keysets: { org: 'org_id', mode: 'mode' },
  nfc_tag_keys: { org: null, edges: [edge('keyset_id', 'nfc_tag_keysets')] },
  nfc_sun_authorities: { org: 'org_id', mode: 'mode' },
  nfc_sun_authority_receipts: { org: 'org_id', mode: 'mode' },
  nfc_tag_sun: { org: null, edges: [edge('tag_id', 'nfc_tags')] },
  // Programming a blank tag (0210): a program row per tag trip, and the admin keys a programmed tag keeps.
  nfc_tag_programs: { org: 'org_id', mode: 'mode' },
  // Writing a Basic tag (0531): a hold per write, with the tag's sealed password.
  nfc_tag_writes: { org: 'org_id', mode: 'mode' },
  // Console tag jobs (0552): one live job per device, and what a device reports it can write.
  nfc_tag_jobs: { org: 'org_id', mode: 'mode' },
  nfc_tag_keying: { org: 'org_id', mode: 'mode' },
  nfc_tag_device_caps: { org: 'org_id', mode: 'mode', conflict: ['scanner_id'] },
  nfc_tag_admin_keys: { org: null, edges: [edge('tag_id', 'nfc_tags')] },
};
