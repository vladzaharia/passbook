import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { ScannerAppListSchema } from '../../../shared/contracts/index.ts';
import {
  availableScannerApps,
  isAllowedScannerAppUrl,
  SCANNER_APP_HOSTS,
  SCANNER_APPS,
  type ScannerAppChannel,
} from '../../../shared/scanner-apps.ts';
import { createApp } from '../../app.ts';
import { buildOpenApiDocument } from '../../platform/openapi-document.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

describe('scanner app list', () => {
  it('uses https URLs on allowed hosts only', () => {
    // A channel may have no URL (it is then left out); every URL it does have passes the allowlist.
    for (const c of SCANNER_APPS) {
      if (!c.url) continue;
      const u = new URL(c.url);
      expect(u.protocol, c.kind).toBe('https:');
      expect(SCANNER_APP_HOSTS, c.kind).toContain(u.hostname);
      expect(isAllowedScannerAppUrl(c.url), c.kind).toBe(true);
    }
    expect(SCANNER_APPS.some((c) => c.kind === 'installPage')).toBe(true);
    expect(isAllowedScannerAppUrl('http://vladzaharia.github.io/x')).toBe(false);
    expect(isAllowedScannerAppUrl('https://evil.example/x')).toBe(false);
    expect(isAllowedScannerAppUrl('https://vladzaharia.github.io.evil.example/x')).toBe(false);
    expect(isAllowedScannerAppUrl('nope')).toBe(false);
    expect(isAllowedScannerAppUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedScannerAppUrl('https://user@vladzaharia.github.io/passbook/')).toBe(false);
    expect(isAllowedScannerAppUrl('https://user:pw@vladzaharia.github.io/passbook/')).toBe(false);
    expect(isAllowedScannerAppUrl('https://vladzaharia.github.io:8443/passbook/')).toBe(false);
    expect(isAllowedScannerAppUrl('https://vladzaharia.github.io/other/')).toBe(false);
    expect(isAllowedScannerAppUrl('https://vladzaharia.github.io/passbook-evil/')).toBe(false);
    expect(isAllowedScannerAppUrl('https://vladzaharia.github.io/passbook/')).toBe(true);
  });

  it('accepts a mixed-case host and returns the normalized href', () => {
    const base = {
      platform: 'ios',
      kind: 'altstore',
      label: 'A',
      availability: 'sideload',
    } as const;
    const url = 'https://VladZaharia.GitHub.io/passbook/altstore/source.json';
    expect(isAllowedScannerAppUrl(url)).toBe(true);
    expect(availableScannerApps([{ ...base, url }]).map((c) => c.url)).toEqual([
      'https://vladzaharia.github.io/passbook/altstore/source.json',
    ]);
  });

  it('drops a channel without a URL or off the allowlist', () => {
    const base = {
      platform: 'ios',
      kind: 'testflight',
      label: 'T',
      availability: 'invite',
    } as const;
    const list: ScannerAppChannel[] = [
      base,
      { ...base, url: 'https://evil.example/x' },
      { ...base, url: 'https://testflight.apple.com/join/abc' },
    ];
    expect(availableScannerApps(list).map((c) => c.url)).toEqual([
      'https://testflight.apple.com/join/abc',
    ]);
  });
});

describe('GET /api/v1/scanner-apps', () => {
  it('answers 401 without a session', async () => {
    await expectProblem(await h.call('/api/v1/scanner-apps'), 401, 'UNAUTHENTICATED');
  });

  it('answers 401 to an API key', async () => {
    const fake = fakeAuth();
    const app = createApp({ stores: fake.stores });
    const res = await app.request(
      'https://wallet.test/api/v1/scanner-apps',
      { headers: fake.apiKey() },
      h.env,
    );
    await expectProblem(res, 401, 'UNAUTHENTICATED');
  });

  it('returns the contract shape, only channels with URLs, to a session', async () => {
    const f = fixtures(h.env, h.clock);
    const user = await makeUser(f);
    const session = await makeSession(f, { userId: user.id });
    const res = await h.call('/api/v1/scanner-apps', { headers: session.headers });
    expect(res.status).toBe(200);
    const body = ScannerAppListSchema.strict().parse(await res.json());
    const all = [...body.ios, ...body.android];
    expect(all.length).toBe(availableScannerApps().length);
    expect(all.every((c) => isAllowedScannerAppUrl(c.url))).toBe(true);
    expect(body.ios.every((c) => c.platform === 'ios')).toBe(true);
    expect(body.android.every((c) => c.platform === 'android')).toBe(true);
  });

  it('is in the OpenAPI document', async () => {
    const doc = buildOpenApiDocument(createApp({ stores: fakeAuth().stores })) as {
      paths: Record<string, { get?: { tags?: string[] } }>;
    };
    expect(doc.paths['/api/v1/scanner-apps']?.get).toBeDefined();
  });
});
