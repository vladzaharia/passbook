import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { seedBundlePrincipal } from '../bundles/test-auth-fixtures.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { CLAIM_GRANT_TTL_MS } from './claims.ts';
import { printCodeGlobalRef } from './codes.ts';

let kit: ScanKit;
let headers: Record<string, string>;
let app: ReturnType<typeof createApp>;
let seq = 0;
const json = { 'content-type': 'application/json' };
const BLOCK = { schema: 1, size: 'a4', barcode: 'qr' };
const API = `${ORIGIN}/api/v1`;

beforeAll(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  app = createApp({ stores: fake.stores, clock: kit.clock });
  headers = fake.admin();
  await seedBundlePrincipal(kit, fake, headers);
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'print.enabled', 'true', 'test', 1)",
  );
  clearSettingsCache(kit.env.DB);
});

const admin = (method: string, path: string, body?: unknown) =>
  app.request(
    `${API}${path}`,
    {
      method,
      headers: { ...headers, ...json },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    kit.env,
  );
/** A public caller: no credentials, its own network so the claim limit is per test. */
const claim = (code: string, ip = `198.51.${seq++ % 250}.1`) =>
  app.request(
    `${API}/public/print-claims`,
    {
      method: 'POST',
      headers: { ...json, origin: ORIGIN, 'cf-connecting-ip': ip },
      body: JSON.stringify({ code }),
    },
    kit.env,
  );
const grantGet = (href: string) =>
  app.request(
    `${ORIGIN}${href}`,
    { headers: { 'cf-connecting-ip': `198.52.${seq++ % 250}.1` } },
    kit.env,
  );

/** A template whose paper block is `paper`, a pass on it with paper on, and a minted print. */
async function printed(paper: Record<string, unknown> = { ...BLOCK, add: true }) {
  const tpl = await kit.scanTemplate(
    `Claims ${seq++}`,
    { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
    { paper },
  );
  const pass = await kit.scanPass(tpl);
  expect(
    (await admin('PUT', `/passes/${pass.id}/channels`, { channels: { paper: 'on' } })).status,
  ).toBe(200);
  const res = await admin('POST', `/passes/${pass.id}/prints`);
  const print = (await res.json()) as { id: string; code: string };
  return { pass, print };
}
const refusal = async (res: Response) => {
  expect(res.status).toBe(404);
  return (await res.text()).replace(/"requestId":"[^"]*"/, '');
};
const claimedAt = (printId: string) =>
  first<{ claimed_at: number | null }>(
    kit.env.DB,
    'SELECT claimed_at FROM pass_prints WHERE id = ?',
    [printId],
  );

describe('minting', () => {
  it('writes the global reference, never the code', async () => {
    const { print } = await printed();
    const row = await first<{ print_code_global: string }>(
      kit.env.DB,
      'SELECT print_code_global FROM pass_prints WHERE id = ?',
      [print.id],
    );
    expect(row?.print_code_global).toBe(await printCodeGlobalRef(kit.env, print.code));
    expect(row?.print_code_global).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(print.code);
  });
});

describe('claiming', () => {
  it('gives wallet buttons for a code, and marks the print claimed', async () => {
    const { pass, print } = await printed();
    const res = await claim(print.code);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const text = await res.text();
    const body = PrintClaimSchema.parse(JSON.parse(text));
    expect(body.buttons.map((b) => b.provider)).toContain('apple');
    expect(body.expiresAt).toBe(kit.clock.now() + CLAIM_GRANT_TTL_MS);
    expect((await claimedAt(print.id))?.claimed_at).toBe(kit.clock.now());
    // The holder link, the pass's credentials and the code appear nowhere in the answer.
    const secrets = await first<{ download_token: string; auth_token: string }>(
      kit.env.DB,
      'SELECT download_token, auth_token FROM passes WHERE id = ?',
      [pass.id],
    );
    for (const secret of [
      secrets?.download_token,
      secrets?.auth_token,
      pass.scanCode,
      print.code,
      '/p/',
    ])
      expect(secret && text.includes(secret)).toBeFalsy();
    const event = await first<{ kind: string; data: string | null }>(
      kit.env.DB,
      "SELECT kind, data FROM pass_events WHERE pass_id = ? AND kind = 'print.claimed'",
      [pass.id],
    );
    expect(event?.kind).toBe('print.claimed');
    expect(event?.data ?? '').not.toContain(print.code);
  });

  it('shows on the print list as claimedAt', async () => {
    const { pass, print } = await printed();
    expect((await claim(print.code)).status).toBe(200);
    const list = (await (await admin('GET', `/passes/${pass.id}/prints`)).json()) as {
      prints: { id: string; claimedAt: number | null }[];
    };
    expect(list.prints.find((p) => p.id === print.id)?.claimedAt).toBe(kit.clock.now());
  });

  it('accepts a typed code, with spaces and lower case', async () => {
    const { print } = await printed();
    const typed = `${print.code.slice(0, 5)} ${print.code.slice(5).toLowerCase()}`;
    expect((await claim(typed)).status).toBe(200);
  });

  it('claims once: the second answer is the refusal', async () => {
    const { print } = await printed();
    expect((await claim(print.code)).status).toBe(200);
    expect(await refusal(await claim(print.code))).toContain('PRINT_CLAIM_REFUSED');
  });

  it('answers every failure alike: unknown, malformed, empty, used, off, staff-only, voided', async () => {
    const off = await printed(BLOCK);
    const staffOnly = await printed({ ...BLOCK, add: true, holder: false });
    const voided = await printed();
    await admin('POST', `/passes/${voided.pass.id}/prints/${voided.print.id}/void`);
    const used = await printed();
    await claim(used.print.code);
    const missing = `P${used.print.code.slice(1).split('').reverse().join('')}`;
    const answers = await Promise.all(
      [
        off.print.code,
        staffOnly.print.code,
        voided.print.code,
        used.print.code,
        missing,
        'nope',
        ' ',
        '\u0000',
      ].map(async (code) => refusal(await claim(code))),
    );
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toContain('PRINT_CLAIM_REFUSED');
    expect((await claimedAt(off.print.id))?.claimed_at).toBeNull();
    expect((await claimedAt(staffOnly.print.id))?.claimed_at).toBeNull();
  });

  it('is off by default for a template', async () => {
    const { print } = await printed(BLOCK);
    await refusal(await claim(print.code));
    const grants = await all(kit.env.DB, 'SELECT id FROM print_claim_grants WHERE print_id = ?', [
      print.id,
    ]);
    expect(grants).toEqual([]);
  });

  it('stops when paper is off on the pass', async () => {
    const { pass, print } = await printed();
    await admin('PUT', `/passes/${pass.id}/channels`, { channels: { paper: 'off' } });
    await refusal(await claim(print.code));
  });

  it('is rate limited per network, and a refusal counts too', async () => {
    const ip = '203.0.113.77';
    const statuses: number[] = [];
    for (let i = 0; i < 14; i += 1) statuses.push((await claim('P'.padEnd(27, 'A'), ip)).status);
    expect(statuses.slice(0, 5).every((s) => s === 404)).toBe(true);
    expect(statuses).toContain(429);
  });

  it('refuses a cross-origin post', async () => {
    const res = await app.request(
      `${API}/public/print-claims`,
      {
        method: 'POST',
        headers: { ...json, origin: 'https://evil.example' },
        body: JSON.stringify({ code: 'x' }),
      },
      kit.env,
    );
    expect(res.status).toBe(403);
  });
});

describe('the grant', () => {
  const grantOf = async (code: string, provider = 'apple') => {
    const body = PrintClaimSchema.parse(await (await claim(code)).json());
    const href = body.buttons.find((b) => b.provider === provider)?.href ?? '';
    return { href, hash: href };
  };

  it('stores only a hash', async () => {
    const { print } = await printed();
    const { href } = await grantOf(print.code);
    const token = href.split('/')[4] ?? '';
    const rows = await all<{ grant_hash: string }>(
      kit.env.DB,
      'SELECT grant_hash FROM print_claim_grants WHERE print_id = ?',
      [print.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.grant_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('works once, and never after ten minutes', async () => {
    const { href } = await grantOf((await printed()).print.code);
    const first = await grantGet(href);
    expect(first.status).not.toBe(404);
    if (first.status === 200) {
      expect(first.headers.get('cache-control')).toContain('no-store');
      expect(first.headers.get('content-type')).toContain('pkpass');
      expect(await refusal(await grantGet(href))).toContain('PRINT_CLAIM_REFUSED');
    }
    const late = await grantOf((await printed()).print.code);
    kit.clock.set(kit.clock.now() + CLAIM_GRANT_TTL_MS + 1);
    try {
      await refusal(await grantGet(late.href));
    } finally {
      kit.clock.set(kit.clock.now() - CLAIM_GRANT_TTL_MS - 1);
    }
  });

  it('is refused for an unknown grant, alike for both buttons', async () => {
    const token = 'A'.repeat(43);
    const a = await refusal(await grantGet(`/api/v1/public/print-claims/${token}/pass.pkpass`));
    const g = await refusal(await grantGet(`/api/v1/public/print-claims/${token}/google`));
    expect(a).toBe(g);
  });

  it('dies with a void of the print', async () => {
    const { pass, print } = await printed();
    const { href } = await grantOf(print.code);
    await admin('POST', `/passes/${pass.id}/prints/${print.id}/void`);
    await refusal(await grantGet(href));
    expect(
      await all(kit.env.DB, 'SELECT id FROM print_claim_grants WHERE print_id = ?', [print.id]),
    ).toEqual([]);
  });

  it('dies with a reprint, and the new print can be claimed', async () => {
    const { pass, print } = await printed();
    const { href } = await grantOf(print.code);
    const again = (await (await admin('POST', `/passes/${pass.id}/prints`)).json()) as {
      code: string;
    };
    await refusal(await grantGet(href));
    await refusal(await claim(print.code));
    expect((await claim(again.code)).status).toBe(200);
  });
});
