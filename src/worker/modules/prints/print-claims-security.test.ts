import { beforeAll, describe, expect, it, vi } from 'vitest';
import { authTokenOf } from '../../../../test/helpers/index.ts';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { renderClaimPage } from '../../ssr/claim-page.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { codeOf, key, startScanCredentialTransfer } from '../scan/test-kit.ts';
import { purgeClaimGrants } from './claims.ts';
import {
  API,
  type ClaimKit,
  claimedAt,
  claimKit,
  refusal,
  setPlatform,
} from './print-claims-test-fixtures.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: [await (await import('./print-claims-design-fixtures.ts')).claimDesign()],
}));

const TYPE = 'pass.im.plrs.wallet';
let ck: ClaimKit;
let kit: ClaimKit['kit'];

beforeAll(async () => {
  ck = await claimKit();
  kit = ck.kit;
});

const grantOf = async (code: string, provider = 'apple') => {
  const res = await ck.claim(code);
  expect(res.status).toBe(200);
  const body = PrintClaimSchema.parse(await res.json());
  return body.buttons.find((b) => b.provider === provider)?.href ?? '';
};

type Printed = Awaited<ReturnType<ClaimKit['printed']>>;
/** Wallet's own call for a pass: its serial and device token. */
async function walletGet(pass: Printed['pass'], token: string) {
  return ck.app.request(
    `${API.replace('/api/v1', '')}/wallet/v1/passes/${TYPE}/${pass.serial}`,
    { headers: { authorization: `ApplePass ${token}` } },
    kit.env,
  );
}
async function scanKind(printed: Printed['pass'], code: string) {
  const s = await kit.scanner({ templateIds: [printed.templateId] });
  const res = await kit.post(s.headers, '/actions', {
    input: { ...codeOf(printed), code },
    clientTs: kit.clock.now(),
    idempotencyKey: key(),
    actionId: 'check_in',
  });
  return ((await res.json()) as { kind?: string }).kind;
}

describe('a claimed copy ends with the print', () => {
  async function ended(end: (p: Printed) => Response | Promise<Response>) {
    const p = await ck.printed();
    const plain = await authTokenOf(kit.env, p.pass);
    expect((await walletGet(p.pass, plain)).status).toBe(200);
    expect((await ck.get(await grantOf(p.print.code))).status).toBe(200);
    const old = { serial: p.pass.serial, code: p.pass.scanCode };
    expect((await end(p)).status).toBeLessThan(300);
    const after = await getPass(kit.env.DB, p.pass.id);
    expect(after?.serial).not.toBe(old.serial);
    expect(after?.scanCodeDigest).not.toBe(p.pass.scanCodeDigest);
    // The old credential: Wallet's call is refused and the old code does not admit.
    expect((await walletGet(p.pass, plain)).status).not.toBe(200);
    expect(await scanKind(p.pass, old.code)).not.toBe('ok');
    return after;
  }

  it('rotates when the print is voided', async () => {
    await ended((p) => ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`));
  });

  it('rotates when the print is reprinted', async () => {
    const after = await ended((p) => ck.admin('POST', `/passes/${p.pass.id}/prints`));
    expect(after?.status).toBe('active');
  });

  it('rotates on New code', async () => {
    await ended((p) => ck.admin('POST', `/passes/${p.pass.id}/new-code`));
  });

  it('leaves an unclaimed print alone when it is voided', async () => {
    const p = await ck.printed();
    const plain = await authTokenOf(kit.env, p.pass);
    expect((await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`)).status).toBe(
      200,
    );
    const after = await getPass(kit.env.DB, p.pass.id);
    expect(after?.serial).toBe(p.pass.serial);
    expect(after?.scanCodeDigest).toBe(p.pass.scanCodeDigest);
    expect((await walletGet(p.pass, plain)).status).toBe(200);
  });
});

describe('a grant is as live as the holder link', () => {
  const staged = async (
    mutate: string,
    params: (string | number)[],
    restore: string,
    table = 'passes',
  ) => {
    const p = await ck.printed();
    const href = await grantOf(p.print.code);
    const fresh = await ck.printed();
    const id = table === 'passes' ? [p.pass.id, fresh.pass.id] : [kit.org.id];
    const run1 = (sql: string) =>
      Promise.all(id.map((i) => run(kit.env.DB, sql, [...(sql === restore ? [] : params), i])));
    await run1(mutate);
    try {
      await refusal(await ck.get(href));
      await refusal(await ck.claim(fresh.print.code));
    } finally {
      await run1(restore);
    }
  };

  it('refuses a removed pass', async () => {
    await staged(
      'UPDATE passes SET removed_at = ? WHERE id = ?',
      [1],
      'UPDATE passes SET removed_at = NULL WHERE id = ?',
    );
  });
  it('refuses a void pass', async () => {
    await staged(
      "UPDATE passes SET status = 'voided' WHERE id = ?",
      [],
      "UPDATE passes SET status = 'active' WHERE id = ?",
    );
  });
  it('refuses a suspended org', async () => {
    await staged(
      "UPDATE orgs SET status = 'suspended' WHERE id = ?",
      [],
      "UPDATE orgs SET status = 'active' WHERE id = ?",
      'orgs',
    );
  });

  it('refuses a pass with a transfer pending', async () => {
    const p = await ck.printed();
    const href = await grantOf(p.print.code);
    const entered = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const put = kit.env.BUCKET.put.bind(kit.env.BUCKET);
    const spy = vi.spyOn(kit.env.BUCKET, 'put').mockImplementation(async (k, v, o) => {
      if (String(k).startsWith(`passes/${p.pass.id}/`)) {
        entered.resolve();
        await held.promise;
      }
      return put(k, v, o);
    });
    const running = startScanCredentialTransfer(kit, p.pass.id);
    try {
      await entered.promise;
      await refusal(await ck.get(href));
    } finally {
      held.resolve();
      await running;
      spy.mockRestore();
    }
  });
});

describe('spending', () => {
  it('does not spend a grant on HEAD', async () => {
    const href = await grantOf((await ck.printed()).print.code);
    expect((await ck.get(href, 'HEAD')).status).toBe(405);
    expect((await ck.get(href)).status).toBe(200);
  });

  it('gives one grant to two concurrent claims', async () => {
    const { print } = await ck.printed();
    const results = await Promise.all([ck.claim(print.code), ck.claim(print.code)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    const grants = await all(kit.env.DB, 'SELECT id FROM print_claim_grants WHERE print_id = ?', [
      print.id,
    ]);
    expect(grants).toHaveLength(1);
  });

  it('gives one file to two concurrent downloads', async () => {
    const href = await grantOf((await ck.printed()).print.code);
    const results = await Promise.all([ck.get(href), ck.get(href)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
  });

  it('spends a Google grant before the offer is issued', async () => {
    const href = await grantOf((await ck.printed()).print.code);
    const token = href.split('/')[5] ?? '';
    const used = () =>
      first<{ used_at: number | null }>(
        kit.env.DB,
        'SELECT used_at FROM print_claim_grants WHERE grant_hash = ?',
        [hex],
      );
    const hex = await sha256Hex(token);
    expect((await used())?.used_at).toBeNull();
    await ck.get(`/api/v1/public/print-claims/${token}/google`);
    expect((await used())?.used_at).not.toBeNull();
    await refusal(await ck.get(`/api/v1/public/print-claims/${token}/google`));
    await refusal(await ck.get(href));
  });

  it('claims only after a tap', () => {
    const html = renderClaimPage('n');
    expect(html.indexOf('fetch(')).toBeGreaterThan(html.indexOf("addEventListener('click'"));
    expect(html).toContain("referrerPolicy:'same-origin'");
    expect(html.indexOf('replaceState')).toBeLessThan(html.indexOf('decodeURIComponent'));
  });
});

describe('the platform switch', () => {
  it('refuses every route and draws no claim code while off', async () => {
    const { pass, print } = await ck.printed();
    const href = await grantOf(print.code);
    const pdf = async () =>
      new Uint8Array(await (await ck.admin('GET', `/passes/${pass.id}/print/pdf`)).arrayBuffer());
    const on = await pdf();
    await setPlatform(kit, 'print.claims.enabled', false);
    try {
      await refusal(await ck.claim(print.code));
      await refusal(await ck.get(href));
      await refusal(await ck.get(href.replace('pass.pkpass', 'google')));
      expect(await pdf()).not.toEqual(on);
    } finally {
      await setPlatform(kit, 'print.claims.enabled', true);
    }
    expect((await ck.get(href)).status).toBe(200);
  });

  it('is off by default', async () => {
    const off = await claimKit(false);
    try {
      const { print } = await off.printed();
      await refusal(await off.claim(print.code));
    } finally {
      await setPlatform(kit, 'print.claims.enabled', true);
    }
  });
});

describe('hardening', () => {
  it('refuses an Origin of null and allows same-origin fetch metadata', async () => {
    const p = await ck.printed();
    const post = (headers: Record<string, string>) =>
      ck.app.request(
        `${API}/public/print-claims`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ code: p.print.code }),
        },
        kit.env,
      );
    expect((await post({ origin: 'null' })).status).toBe(403);
    expect((await post({ origin: 'null', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'same-origin' })).status).toBe(200);
  });

  it('keeps print_code_global immutable', async () => {
    const { print } = await ck.printed();
    await expect(
      run(kit.env.DB, "UPDATE pass_prints SET print_code_global = 'x' WHERE id = ?", [print.id]),
    ).rejects.toThrow();
  });

  it('purges expired and spent grants and keeps live ones', async () => {
    const live = await ck.printed();
    const old = await ck.printed();
    await grantOf(live.print.code);
    await grantOf(old.print.code);
    await run(kit.env.DB, 'UPDATE print_claim_grants SET expires_at = 1 WHERE print_id = ?', [
      old.print.id,
    ]);
    await purgeClaimGrants({ ...kit.ctx, env: kit.env });
    const ids = (
      await all<{ print_id: string }>(kit.env.DB, 'SELECT print_id FROM print_claim_grants')
    ).map((r) => r.print_id);
    expect(ids).toContain(live.print.id);
    expect(ids).not.toContain(old.print.id);
    expect((await claimedAt(kit, old.print.id))?.claimed_at).not.toBeNull();
    expect(await first(kit.env.DB, 'SELECT 1 AS x')).toBeTruthy();
  });
});
