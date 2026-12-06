import { describe, expect, it } from 'vitest';
import {
  buildModel,
  detailsText,
  formatTime,
  safePath,
  supportHref,
  supportRows,
} from './model.ts';

const AT = Date.UTC(2026, 11, 5, 22, 53);

describe('safePath', () => {
  it('drops the query and hash and hides capability and opaque segments', () => {
    expect(safePath('/admin/passes?token=abc#x')).toBe('/admin/passes');
    expect(safePath('/join/9f3a0c2d11')).toBe('/join/…');
    expect(safePath('/x/abcdefghijklmnopqrstuvwxyz')).toBe('/x/…');
    expect(safePath('/u/a@b.co')).toBe('/u/…');
    expect(safePath('/p/0190f2c4-aaaa-7bbb-8ccc-0123456789ab')).toBe('/p/…');
  });

  it('keeps a UUID that is not behind a capability', () => {
    expect(safePath('/admin/passes/0190f2c4-aaaa-7bbb-8ccc-0123456789ab')).toBe(
      '/admin/passes/0190f2c4-aaaa-7bbb-8ccc-0123456789ab',
    );
  });
});

describe('formatTime', () => {
  it('uses the org zone and falls back to Los Angeles, never UTC', () => {
    expect(formatTime(AT, 'America/New_York')).toContain('5:53 PM EST');
    expect(formatTime(AT, 'Not/AZone')).toContain('2:53 PM PST');
    expect(formatTime(AT, 'America/Los_Angeles')).not.toContain('UTC');
  });
});

describe('buildModel', () => {
  it('derives the status line, support code and a developer problem body', () => {
    const m = buildModel(
      { status: 500, requestId: 'req-1', audience: 'developer', build: '0123456789' },
      AT,
    );
    expect(m.statusLine).toBe('500 INTERNAL');
    expect(m.supportCode).toMatch(/^[0-9A-Z]{3}-[0-9A-Z]{3}$/);
    expect(m.build).toBe('01234567');
    expect(m.problem).toMatchObject({ status: 500, code: 'INTERNAL', requestId: 'req-1' });
  });

  it('fills {org} and never reports a client-side failure', () => {
    const m = buildModel(
      { slug: 'unavailable-legal', audience: 'holder', org: { name: 'Henry' } },
      AT,
    );
    expect(m.sentence).toContain('Contact Henry');
    expect(m.reported).toBe(false);
    expect(detailsText(m)).not.toContain('Reported');
  });
});

describe('support details', () => {
  it('shows a holder only the time, and staff no page', () => {
    expect(
      supportRows(buildModel({ status: 404, audience: 'holder' }, AT)).map((r) => r[0]),
    ).toEqual(['Time']);
    const staff = supportRows(buildModel({ status: 404, audience: 'staff', requestId: 'r' }, AT));
    expect(staff.map((r) => r[0])).not.toContain('Page');
  });

  it('puts the details in the support mail, and none for staff', () => {
    const console = buildModel({ status: 500, requestId: 'req-1' }, AT);
    expect(supportHref(console)).toMatch(/^mailto:support@passbook\.mobile\?subject=/);
    expect(supportHref(buildModel({ status: 500, audience: 'staff' }, AT))).toBeNull();
    expect(
      supportHref(
        buildModel({ status: 500, audience: 'holder', org: { supportEmail: 'a@b.co' } }, AT),
      ),
    ).toBe('mailto:a@b.co');
  });

  it('links an org support page only over https or mailto', () => {
    const href = (supportUrl: string) =>
      supportHref(buildModel({ status: 500, audience: 'holder', org: { supportUrl } }, AT));
    expect(href('https://help.example.com/x')).toBe('https://help.example.com/x');
    expect(href('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(href('javascript:alert(1)')).toBeNull();
    expect(href('data:text/html,x')).toBeNull();
    expect(href('http://example.com')).toBeNull();
    expect(href('not a url')).toBeNull();
    expect(href(' JavaScript:alert(1)')).toBeNull();
    expect(href('JAVASCRIPT:alert(1)')).toBeNull();
    expect(href('\tdata:text/html,x')).toBeNull();
    expect(href('HTTPS://example.com')).toBe('https://example.com/');
    expect(href('  https://example.com/a  ')).toBe('https://example.com/a');
    expect(href('MAILTO:a@b.co')).toBe('mailto:a@b.co');
  });
});
