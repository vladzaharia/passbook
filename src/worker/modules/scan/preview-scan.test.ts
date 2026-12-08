import { describe, expect, it } from 'vitest';
import {
  carriesUuid,
  ScreenPreviewRequestSchema,
  ScreenPreviewSchema,
  type SettingsView,
  STAFF_PREVIEW_STATES,
} from '../../../shared/contracts/scan-settings-view.ts';
import { staffPreview } from './preview-scan.ts';

const ID = '01900000-0000-7000-8000-000000000001';
const view: SettingsView = { kind: 'scanner', level: 'org', revision: 1, presets: [], groups: [] };

const request = (
  kind: 'scanner' | 'operator',
  state: (typeof STAFF_PREVIEW_STATES)[number],
  groups = {},
) =>
  ScreenPreviewRequestSchema.parse({
    scope: { orgId: ID, timeZone: 'America/Los_Angeles' },
    kind,
    at: { level: 'org' },
    draft: { groups },
    sample: { state },
  });

describe('staff preview handler', () => {
  it.each(['scanner', 'operator'] as const)(
    '%s: every state is a valid, sample-only preview',
    (kind) => {
      for (const state of STAFF_PREVIEW_STATES) {
        const out = staffPreview(request(kind, state) as never, view);
        expect(ScreenPreviewSchema.parse(out).kind).toBe(kind);
        expect(carriesUuid(out)).toBe(false);
        expect(JSON.stringify(out)).not.toMatch(/Northwind|@/);
        expect(
          out.kind === kind && (out.view === null) === (state === 'ready' || state === 'lookup'),
        ).toBe(true);
      }
    },
  );

  it('shows LiveCode verified unless the draft drops it', () => {
    const on = staffPreview(request('scanner', 'ok') as never, view);
    expect(on.kind === 'scanner' && on.view?.liveCode).toBe('verified');
    const off = staffPreview(request('scanner', 'ok', { acceptedCodes: ['qr'] }) as never, view);
    expect(off.kind === 'scanner' && off.view?.liveCode).toBeUndefined();
  });

  it('reads the resolved sheet when the draft is silent', () => {
    const resolved: SettingsView = {
      ...view,
      groups: [
        {
          key: 'acceptedCodes',
          source: 'org',
          value: ['qr'],
          parentValue: ['qr'],
          parentSource: 'org',
          levels: ['org'],
        },
      ],
    };
    const out = staffPreview(request('scanner', 'ok') as never, resolved);
    expect(out.kind === 'scanner' && out.view?.liveCode).toBeUndefined();
  });
});
