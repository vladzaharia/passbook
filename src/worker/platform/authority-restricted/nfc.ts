import type { RestrictedEntries } from './types.ts';

const KEYSET_PURPOSES = ['create', 'rotate', 'retire_key', 'revoke_key', 'disable'].map(
  (p) => `org_mode.nfc.keyset.${p}`,
);

export const nfcRestricted: RestrictedEntries = {
  restricted: {
    // Secure tag keys (0129): the five keyset purposes only (re-enrol and import write side rows, not keys).
    nfc_sun_authorities: ['org_mode.nfc.record.local_delegate', 'org_mode.nfc.record.local_return'],
    nfc_sun_authority_receipts: ['org_mode.nfc.record.local_return'],
    nfc_tag_keysets: KEYSET_PURPOSES,
    nfc_tag_keys: KEYSET_PURPOSES,
    tag_record_trust: [
      'org_mode.nfc.record.propose_trust',
      'org_mode.nfc.record.approve_trust',
      'org_mode.nfc.record.compromise',
    ],
    scan_tag_imports: ['org_mode.scan.tag_import'],
    scan_tag_seal_keys: ['org_mode.nfc.record.seal'],
    tag_record_write_holds: ['org_mode.nfc.tag.write'],
    tag_record_activations: ['org_mode.nfc.tag.write'],
    tag_record_exposures: ['org_mode.nfc.record.reserve'],
    tag_record_issues: [
      'org_mode.nfc.record.reserve',
      'org_mode.nfc.record.sign',
      'org_mode.nfc.record.revoke',
    ],
    tag_record_catalogs: [
      'org_mode.nfc.record.propose_catalog',
      'org_mode.nfc.record.approve_catalog',
    ],
  },
};
