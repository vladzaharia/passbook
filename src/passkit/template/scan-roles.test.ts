import { describe, expect, it } from 'vitest';
import type { TemplateManifest } from '../types.ts';
import { scanIssues } from './scan.ts';

const inputs = {
  type: 'object',
  required: ['plan', 'name'],
  properties: {
    plan: { type: 'string' },
    name: { type: 'string' },
    code: { type: 'string' },
    host: { type: 'string' },
    count: { type: 'integer' },
  },
};
const ACCESS = {
  input: { plan: 'plan' },
  plans: [
    { id: 'guest', label: 'Guest', kind: 'guest', days: 1, zones: [{ zone: '*' }] },
    { id: 'gold', label: 'Gold', kind: 'always', zones: [{ zone: '*' }] },
  ],
};
const manifest = (scan: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({
    schema: 1,
    name: 'T',
    inputs: { ...inputs, ...extra },
    sample: {},
    bindings: [{ to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' }],
    display: { title: '{{name}}' },
    scan: { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }], ...scan },
  }) as unknown as TemplateManifest;
const codes = (scan: Record<string, unknown>, extra?: Record<string, unknown>) =>
  scanIssues(manifest(scan, extra))
    .filter((i) => i.severity === 'error')
    .map((i) => i.code);

describe('scan.roles', () => {
  it('accepts a guest code and a host email on optional string inputs', () => {
    expect(codes({ access: ACCESS, roles: { guestCode: 'code', hostEmail: 'host' } })).toEqual([]);
  });

  it('refuses an unknown role and a non-object', () => {
    expect(codes({ access: ACCESS, roles: { nickname: 'name' } })).toEqual(['SCAN_ROLES']);
    expect(codes({ access: ACCESS, roles: 'code' })).toEqual(['SCAN_ROLES']);
  });

  it('refuses a role on a missing or non-text input', () => {
    expect(codes({ access: ACCESS, roles: { guestCode: 'nope' } })).toEqual(['SCAN_ROLES']);
    expect(codes({ access: ACCESS, roles: { hostEmail: 'count' } })).toEqual(['SCAN_ROLES']);
  });

  it('keeps the guest code input name to field-name characters, with no quote or backslash', () => {
    const named = (name: string) =>
      codes(
        { access: ACCESS, roles: { guestCode: name } },
        { properties: { ...inputs.properties, [name]: { type: 'string' } } },
      );
    expect(named('member_no2')).toEqual([]);
    expect(named('member-no')).toEqual([]);
    expect(named('member.no')).toEqual([]);
    expect(named('member"No')).toEqual(['SCAN_ROLES']);
    expect(named('member\\No')).toEqual(['SCAN_ROLES']);
    expect(named('member no')).toEqual(['SCAN_ROLES']);
  });

  it('keeps the guest code input out of the required list', () => {
    expect(
      codes({ access: ACCESS, roles: { guestCode: 'code' } }, { required: ['plan', 'code'] }),
    ).toEqual(['SCAN_ROLES']);
  });

  it('keeps the guest code out of the barcode and the heading', () => {
    const base = manifest({ access: ACCESS, roles: { guestCode: 'code' } });
    const issues = (m: TemplateManifest) =>
      scanIssues(m)
        .filter((i) => i.severity === 'error')
        .map((i) => i.code);
    expect(
      issues({ ...base, bindings: [{ to: { barcode: 0, prop: 'message' }, value: '{{code}}' }] }),
    ).toEqual(['SCAN_ROLES']);
    expect(issues({ ...base, display: { title: '{{name}} {{code}}' } })).toEqual(['SCAN_ROLES']);
    expect(issues({ ...base, display: { title: '{{name}}', subtitle: '{{code}}' } })).toEqual([
      'SCAN_ROLES',
    ]);
    expect(issues(base)).toEqual([]);
  });

  it('allows the guest code in a field binding, and reads only the bare input', () => {
    const base = manifest({ access: ACCESS, roles: { guestCode: 'code' } });
    const issues = (m: TemplateManifest) =>
      scanIssues(m)
        .filter((i) => i.severity === 'error')
        .map((i) => i.code);
    const hidden = { to: { pointer: '/internal' }, value: '{{code}}' };
    expect(issues({ ...base, bindings: [...base.bindings, hidden] })).toEqual(['SCAN_ROLES']);
    const other = { to: { field: 'note' }, value: '{{pass.code}}' };
    expect(issues({ ...base, bindings: [...base.bindings, other] })).toEqual([]);
    const mixed = { to: { field: 'note' }, value: 'Code {{code}}' };
    expect(issues({ ...base, bindings: [...base.bindings, mixed] })).toEqual(['SCAN_ROLES']);
    const field = { to: { field: 'note' }, value: '{{code}}' };
    expect(issues({ ...base, bindings: [...base.bindings, field] })).toEqual([]);
  });

  it('needs an access plan of kind guest for a guest code', () => {
    expect(codes({ roles: { guestCode: 'code' } })).toEqual(['SCAN_ROLES']);
    const noGuest = { ...ACCESS, plans: [ACCESS.plans[1]] };
    expect(codes({ access: noGuest, roles: { guestCode: 'code' } })).toEqual(['SCAN_ROLES']);
    expect(codes({ roles: { hostEmail: 'host' } })).toEqual([]);
    expect(
      codes({ access: ACCESS, roles: { guestCode: 'code' }, lookup: { input: 'code' } }),
    ).toEqual(['SCAN_ROLES']);
  });
});
