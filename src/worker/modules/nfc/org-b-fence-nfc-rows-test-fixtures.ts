import { CLOSED, type FenceRow } from '../scan/org-b-fence-table-test-fixtures.ts';

const START = {
  uid: '04AABBCCDDEEFF',
  version: '0'.repeat(56),
  sig: '0'.repeat(112),
  auth1: '0'.repeat(32),
  purpose: 'blank',
  idem: 'idem-0000001',
};
const RELAY: [number, string] = [403, 'TAG_PROGRAM_RELAY'];

/** Ids `pass`, `type`, `tag`, `binding`, `keyset`, `keyset2`, `version` (a key version). Console-only routes are closed to an org sign-on. */
export const nfcRows: readonly FenceRow[] = [
  { method: 'GET', path: '/nfc/tags?orgId={org}' },
  { method: 'GET', path: '/nfc/tags/{tag}', watch: ['nfc_tags', 'tag'] },
  { method: 'GET', path: '/nfc/tags/{tag}/history', watch: ['nfc_tags', 'tag'] },
  { method: 'GET', path: '/nfc/passes/{pass}/tags', watch: ['passes', 'pass'] },
  { method: 'PATCH', path: '/nfc/tags/{tag}', body: { label: 'x' }, same: CLOSED },
  { method: 'POST', path: '/nfc/tags/{tag}/retire', body: {}, same: CLOSED },
  {
    method: 'POST',
    path: '/nfc/passes/{pass}/tags',
    body: { tagId: '{tag}', binding: 'pass' },
    same: CLOSED,
  },
  { method: 'PATCH', path: '/nfc/bindings/{binding}', body: { binding: 'pass' }, same: CLOSED },
  { method: 'DELETE', path: '/nfc/bindings/{binding}', watch: ['tag_bindings', 'binding'] },
  {
    method: 'POST',
    path: '/nfc/passes/{pass}/tags/assign',
    body: { id: '04AABBCCDDEEFF', binding: 'pass' },
    watch: ['passes', 'pass'],
  },
  {
    method: 'POST',
    path: '/nfc/tags/retire?orgId={org}',
    body: { tagIds: ['{tag}'] },
    watch: ['nfc_tags', 'tag'],
  },
  { method: 'POST', path: '/nfc/tags/{tag}/lost', body: {}, watch: ['nfc_tags', 'tag'] },
  { method: 'POST', path: '/nfc/tags/{tag}/restore', body: {}, watch: ['nfc_tags', 'tag'] },
  { method: 'GET', path: '/nfc/tag-types?orgId={org}' },
  {
    method: 'POST',
    path: '/nfc/tag-types?orgId={org}',
    body: { name: 'New', use: 'staff' },
    count: 'nfc_tag_types',
  },
  {
    method: 'PATCH',
    path: '/nfc/tag-types/{type}',
    body: { version: 1, name: 'x' },
    watch: ['nfc_tag_types', 'type'],
  },
  {
    method: 'POST',
    path: '/nfc/tag-types/{type}/archive',
    body: { version: 1 },
    watch: ['nfc_tag_types', 'type'],
  },
  { method: 'GET', path: '/nfc/keysets?orgId={org}', same: CLOSED },
  {
    method: 'POST',
    path: '/nfc/keysets?orgId={org}',
    body: { name: 'New', generate: true },
    count: 'nfc_tag_keysets',
  },
  {
    method: 'POST',
    path: '/nfc/keysets/{keyset}/rotate',
    body: { generate: true },
    watch: ['nfc_tag_keysets', 'keyset'],
  },
  {
    method: 'POST',
    path: '/nfc/keysets/{keyset}/keys/{version}/retire',
    watch: ['nfc_tag_keysets', 'keyset'],
  },
  {
    method: 'POST',
    path: '/nfc/keysets/{keyset}/keys/{version}/revoke',
    watch: ['nfc_tag_keysets', 'keyset'],
  },
  {
    method: 'POST',
    path: '/nfc/keysets/{keyset}/reenrol',
    body: { toKeysetId: '{keyset2}' },
    watch: ['nfc_tag_keysets', 'keyset'],
  },
  {
    method: 'POST',
    path: '/nfc/keysets/{keyset}/import',
    body: { csv: 'x', dryRun: true },
    watch: ['nfc_tag_keysets', 'keyset'],
  },
  {
    method: 'POST',
    path: '/nfc/keysets/{keyset}/disable',
    watch: ['nfc_tag_keysets', 'keyset'],
  },
  // Programming a tag is for an org-bound key only: any session is refused, whichever org it names.
  { method: 'POST', path: '/nfc/tag-programs', body: START, same: RELAY },
  {
    method: 'POST',
    path: '/nfc/tag-programs/{tag}/auth',
    body: { responses: ['00'] },
    same: RELAY,
  },
  {
    method: 'POST',
    path: '/nfc/tag-programs/{tag}/probe',
    body: { responses: ['00'] },
    same: RELAY,
  },
  {
    method: 'POST',
    path: '/nfc/tag-programs/{tag}/reauth',
    body: { responses: ['00'] },
    same: RELAY,
  },
  {
    method: 'POST',
    path: '/nfc/tag-programs/{tag}/result',
    body: { responses: ['00'], readback: { tech: 'a', uid: '04AABBCCDDEEFF', source: 'reader' } },
    same: RELAY,
  },
  {
    method: 'POST',
    path: '/nfc/tag-programs/{tag}/abort',
    body: { responses: [], why: 'lost' },
    same: RELAY,
  },
];
