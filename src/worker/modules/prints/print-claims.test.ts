import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { printCodeCheck } from '../../../shared/print-code.ts';
import { all, first } from '../../platform/db.ts';
import { CLAIM_GRANT_TTL_MS } from './claims.ts';
import { printCodeGlobalRef } from './codes.ts';
import {
  API,
  BLOCK,
  type ClaimKit,
  claimedAt as claimedAtOf,
  claimKit,
  refusal,
} from './print-claims-test-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: [await (await import('./print-claims-design-fixtures.ts')).claimDesign()],
}));

let ck: ClaimKit;
let kit: ClaimKit['kit'];
let admin: ClaimKit['admin'];
let claim: ClaimKit['claim'];
let grantGet: ClaimKit['get'];
let printed: ClaimKit['printed'];
const json = { 'content-type': 'application/json' };
const claimedAt = (printId: string) => claimedAtOf(kit, printId);

beforeAll(async () => {
  ck = await claimKit();
  ({ kit, admin, claim, printed } = ck);
  grantGet = ck.get;
});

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

  it('claims once: the second answer says it was already added to a phone', async () => {
    const { print } = await printed();
    expect((await claim(print.code)).status).toBe(200);
    const again = await claim(print.code);
    expect(again.status).toBe(409);
    const text = await again.text();
    expect(text).toContain('PRINT_CLAIM_USED');
    expect(text).toContain('Already added to a phone');
  });

  it('mails the holder once when the claim succeeds, without the code or a link', async () => {
    const { print } = await printed(undefined, 'holder@example.test');
    const before = kit.mailer.sent.length;
    expect((await claim(print.code)).status).toBe(200);
    // The mail is handed to waitUntil, so the 200 never waits for it.
    await vi.waitFor(() => expect(kit.mailer.sent.length).toBe(before + 1));
    const sent = kit.mailer.sent.slice(before);
    expect(sent[0]?.to).toBe('holder@example.test');
    expect(sent[0]?.subject).toBe('Your pass was added to a phone');
    expect(JSON.stringify(sent[0])).not.toContain(print.code);
    await claim(print.code);
    expect(kit.mailer.sent.length).toBe(before + 1);
  });

  it('answers every failure alike: unknown, malformed, empty, off, staff-only, voided', async () => {
    const off = await printed(BLOCK);
    const staffOnly = await printed({ ...BLOCK, add: true, holder: false });
    const voided = await printed();
    await admin('POST', `/passes/${voided.pass.id}/prints/${voided.print.id}/void`);
    const payload = 'CFHJKMPRTVWX23456789CFHJKMPRTV';
    const unknown = payload + printCodeCheck(payload);
    const badCheck = `${unknown.slice(0, 31)}${unknown[31] === '2' ? '3' : '2'}`;
    const answers = await Promise.all(
      [
        off.print.code,
        staffOnly.print.code,
        voided.print.code,
        unknown,
        badCheck,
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
    for (let i = 0; i < 125; i += 1) statuses.push((await claim('P'.padEnd(27, 'A'), ip)).status);
    expect(statuses.slice(0, 5).every((s) => s === 404)).toBe(true);
    expect(statuses).toContain(429);
    // Its neighbour in the same /24 is a different address with its own allowance.
    expect((await claim('P'.padEnd(27, 'A'), '203.0.113.78')).status).toBe(404);
  });

  it('refuses a cross-origin post', async () => {
    const res = await ck.app.request(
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
    return { href };
  };

  it('stores only a hash', async () => {
    const { print } = await printed();
    const { href } = await grantOf(print.code);
    const token = href.split('/')[5] ?? '';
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
    const { print } = await printed();
    const { href } = await grantOf(print.code);
    const download = await grantGet(href);
    expect(download.status).toBe(200);
    expect(
      await first(
        kit.env.DB,
        'SELECT 1 FROM pass_personalization_windows w JOIN pass_prints p ON p.pass_id = w.pass_id WHERE p.id = ?',
        [print.id],
      ),
    ).not.toBeNull();
    expect(download.headers.get('cache-control')).toContain('no-store');
    expect(download.headers.get('content-type')).toContain('pkpass');
    expect(await refusal(await grantGet(href))).toContain('PRINT_CLAIM_REFUSED');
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
