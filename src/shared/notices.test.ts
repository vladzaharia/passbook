import { describe, expect, it } from 'vitest';
import { affectsScanning, incidentSurfaces, PUBLIC_RESOLVED_DAYS } from './notices.ts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const open = {
  audience: 'all',
  component: 'api',
  impact: 'outage',
  resolvedAt: null,
  withdrawnAt: null,
} as const;

describe('affectsScanning', () => {
  it('takes scanning at any impact', () => {
    expect(affectsScanning('scanning', 'notice')).toBe(true);
  });
  it('takes the whole service and the API only when degraded or worse', () => {
    expect(affectsScanning(null, 'notice')).toBe(false);
    expect(affectsScanning(null, 'degraded')).toBe(true);
    expect(affectsScanning('api', 'outage')).toBe(true);
  });
  it('leaves out components a door check-in does not depend on', () => {
    for (const c of ['apple_push', 'email', 'webhooks', 'google', 'samsung'] as const)
      expect(affectsScanning(c, 'outage')).toBe(false);
  });
});

describe('incidentSurfaces', () => {
  it('puts an open platform-wide outage everywhere, and it cannot be closed', () => {
    expect(incidentSurfaces(open, NOW)).toEqual({
      publicPage: true,
      consoleBanner: true,
      scanners: true,
      dismissible: false,
    });
  });
  it('keeps a targeted incident off the public page', () => {
    const s = incidentSurfaces({ ...open, audience: 'orgs', impact: 'degraded' }, NOW);
    expect(s.publicPage).toBe(false);
    expect(s.consoleBanner).toBe(true);
    expect(s.dismissible).toBe(true);
  });
  it('drops scanners at resolve and the public page after the window', () => {
    const just = incidentSurfaces({ ...open, resolvedAt: NOW - DAY / 2 }, NOW);
    expect(just).toEqual({
      publicPage: true,
      consoleBanner: true,
      scanners: false,
      dismissible: true,
    });
    const nextDay = incidentSurfaces({ ...open, resolvedAt: NOW - 2 * DAY }, NOW);
    expect(nextDay).toMatchObject({ publicPage: true, consoleBanner: false });
    const old = incidentSurfaces(
      { ...open, resolvedAt: NOW - (PUBLIC_RESOLVED_DAYS + 1) * DAY },
      NOW,
    );
    expect(old).toMatchObject({ publicPage: false, consoleBanner: false });
  });
  it('keeps a resolved incident on the public page up to and including the window edge, as the SQL does', () => {
    const edge = incidentSurfaces({ ...open, resolvedAt: NOW - PUBLIC_RESOLVED_DAYS * DAY }, NOW);
    expect(edge.publicPage).toBe(true);
    const past = incidentSurfaces(
      { ...open, resolvedAt: NOW - PUBLIC_RESOLVED_DAYS * DAY - 1 },
      NOW,
    );
    expect(past.publicPage).toBe(false);
  });
  it('shows a withdrawn incident nowhere', () => {
    expect(incidentSurfaces({ ...open, withdrawnAt: NOW }, NOW)).toEqual({
      publicPage: false,
      consoleBanner: false,
      scanners: false,
      dismissible: false,
    });
  });
});
