import { describe, expect, it } from 'vitest';
import { applyMapping } from '../../modules/connections/mapping.ts';
import { UpstreamError } from '../../platform/errors.ts';
import type { SafeFetch, SafeResponse } from '../../platform/safe-fetch.ts';
import { assertSafeUrl } from '../../platform/safe-fetch.ts';
import { type ConnectorContext, ConnectorError } from '../types.ts';
import connector from './index.ts';

type Cfg = ReturnType<typeof connector.configSchema.parse>;

const URL_ = 'https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=0&single=true&output=csv';

function harness(
  csv: string | (() => string),
  over: { status?: number; throws?: Error; linked?: string[] } = {},
) {
  const logs: { event: string; data?: unknown }[] = [];
  const calls: string[] = [];
  const fetch: SafeFetch = async (url) => {
    calls.push(url);
    if (over.throws) throw over.throws;
    const bytes = new TextEncoder().encode(typeof csv === 'function' ? csv() : csv);
    return {
      status: over.status ?? 200,
      headers: new Headers(),
      body: bytes,
      text: () => new TextDecoder().decode(bytes),
      json: <T>() => JSON.parse(new TextDecoder().decode(bytes)) as T,
    } satisfies SafeResponse;
  };
  const ctx: ConnectorContext<Cfg, unknown> = {
    connection: {
      id: 'c1',
      orgId: 'o1',
      generation: 1,
      config: connector.configSchema.parse({ url: URL_, idColumn: 'Id' }),
    },
    secrets: undefined,
    now: () => 0,
    fetch,
    ...(over.linked
      ? {
          linked: {
            refs: async (after: string, limit: number) =>
              [...(over.linked ?? [])]
                .sort()
                .filter((r) => r > after)
                .slice(0, limit),
            unseen: async () => [],
            counts: async () => ({ linked: 0, seen: 0, unseen: 0 }),
          },
        }
      : {}),
    signal: new AbortController().signal,
    log: (event, data) => logs.push({ event, data }),
  };
  return { ctx, logs, calls };
}

const sheet = (n: number, extra = '') =>
  `Id,Name,Email\n${Array.from({ length: n }, (_, i) => `A${i},Name ${i},n${i}@x.co`).join('\n')}${extra}`;

describe('csv-url config', () => {
  it.each([
    [{ url: 'http://docs.example.com/a.csv', idColumn: 'Id' }],
    [{ url: 'https://u:p@docs.example.com/a.csv', idColumn: 'Id' }],
    [{ url: 'https://docs.example.com/a.csv#frag', idColumn: 'Id' }],
    [{ url: URL_, idColumn: '' }],
    [{ url: URL_ }],
  ])('refuses %j', (cfg) => expect(connector.configSchema.safeParse(cfg).success).toBe(false));

  it('allows a query string, and names its one fetched url for the save-time check', () => {
    const c = connector.configSchema.parse({ url: URL_, idColumn: 'Id' });
    expect(connector.urls?.(c)).toEqual([URL_]);
    expect(() => assertSafeUrl(URL_)).not.toThrow();
    expect(() => assertSafeUrl('https://10.0.0.1/a.csv')).toThrow();
    expect(() => assertSafeUrl('https://localhost/a.csv')).toThrow();
  });

  it('asks for a bounded response and a few redirects', () => {
    expect(connector.defaults).toMatchObject({
      maxResponseBytes: 2_000_000,
      maxRedirects: 3,
      requestsPerMinute: 6,
      maxConcurrency: 1,
    });
  });
});

describe('listChanges', () => {
  it('lists rows as records keyed by header, leaving blank cells out', async () => {
    const { ctx } = harness('Id,Name,Email\nA1,Maya,\nA2,Jo,jo@x.co');
    const r = await connector.listChanges?.(ctx, null);
    expect(r?.changes).toEqual([
      { ref: 'A1', record: { Id: 'A1', Name: 'Maya' } },
      { ref: 'A2', record: { Id: 'A2', Name: 'Jo', Email: 'jo@x.co' } },
    ]);
    expect(r?.hasMore).toBe(false);
    expect(r?.cursor).toMatch(/^c1:done::[0-9a-f]{16}$/);
  });

  it('pages 200 rows at a time on an offset and hash cursor', async () => {
    const { ctx } = harness(sheet(450));
    const first = await connector.listChanges?.(ctx, null);
    expect(first?.changes).toHaveLength(200);
    expect(first?.hasMore).toBe(true);
    const second = await connector.listChanges?.(ctx, first?.cursor ?? null);
    expect(second?.changes[0]?.ref).toBe('A200');
    const third = await connector.listChanges?.(ctx, second?.cursor ?? null);
    expect(third?.changes).toHaveLength(50);
    expect(third?.hasMore).toBe(false);
    // Done: the same file lists nothing more.
    const idle = await connector.listChanges?.(ctx, third?.cursor ?? null);
    expect(idle?.changes).toEqual([]);
  });

  it('starts again at 0 when the file changed under the cursor, or the cursor is broken', async () => {
    let body = sheet(300);
    const { ctx } = harness(() => body);
    const first = await connector.listChanges?.(ctx, null);
    body = sheet(300, '\nB1,New,b@x.co');
    const after = await connector.listChanges?.(ctx, first?.cursor ?? null);
    expect(after?.changes).toHaveLength(200);
    expect(after?.changes[0]?.ref).toBe('A0');
    for (const bad of ['x', '-5:abc', '9999999999999999999:abc', ':']) {
      expect((await connector.listChanges?.(ctx, bad))?.changes[0]?.ref).toBe('A0');
    }
  });

  it('skips rows with no ID and repeated IDs, and logs each with its code', async () => {
    const { ctx, logs } = harness('Id,Name\nA1,One\n,Blank\nA1,Dup\nA2,Two\n  ,Spaces');
    const r = await connector.listChanges?.(ctx, null);
    expect(r?.changes.map((c) => c.ref)).toEqual(['A1', 'A2']);
    expect(r?.changes[0]?.record).toEqual({ Id: 'A1', Name: 'One' });
    expect(logs).toEqual([
      { event: 'csv_row_no_id', data: { code: 'CSV_ROW_NO_ID', rows: 2 } },
      { event: 'csv_row_dup_id', data: { code: 'CSV_ROW_DUP_ID', rows: 1 } },
    ]);
  });

  it('fails the run as a permanent CONFIG when the file has more than 2,000 rows', async () => {
    const { ctx } = harness(sheet(2001));
    await expect(connector.listChanges?.(ctx, null)).rejects.toMatchObject({
      code: 'CONFIG',
      permanent: true,
    });
    expect((await connector.listChanges?.(harness(sheet(2000)).ctx, null))?.changes).toHaveLength(
      200,
    );
  });

  it('fails permanently when the ID column is not in the file, and retries other bad files', async () => {
    const noId = harness('Name\nMaya');
    await expect(connector.listChanges?.(noId.ctx, null)).rejects.toMatchObject({
      code: 'CONFIG',
      permanent: true,
    });
    const html = harness('PK\u0003\u0004zip');
    await expect(connector.listChanges?.(html.ctx, null)).rejects.toMatchObject({
      code: 'INVALID_PAYLOAD',
      permanent: false,
    });
    const empty = harness('   ');
    await expect(connector.listChanges?.(empty.ctx, null)).rejects.toBeInstanceOf(ConnectorError);
  });

  it('maps HTTP and transport failures to connector codes without echoing the link', async () => {
    for (const [status, code] of [
      [401, 'AUTH'],
      [403, 'FORBIDDEN'],
      [429, 'RATE_LIMITED'],
      [500, 'UPSTREAM'],
    ] as const)
      await expect(
        connector.listChanges?.(harness('x', { status }).ctx, null),
      ).rejects.toMatchObject({ code });
    const refused = harness('x', { throws: new UpstreamError('x', 'REDIRECT_BLOCKED') });
    const err = await connector.listChanges?.(refused.ctx, null).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'UPSTREAM' });
    expect(String((err as Error).message)).not.toContain('google');
  });
});

async function drain(
  ctx: ConnectorContext<Cfg, unknown>,
  cursor: string | null,
): Promise<{ changes: { ref: string; missing?: boolean }[]; cursor: string }> {
  const changes: { ref: string; missing?: boolean }[] = [];
  let at = cursor;
  for (;;) {
    const r = await connector.listChanges?.(ctx, at);
    if (!r) throw new Error('no listing');
    changes.push(...r.changes);
    at = r.cursor;
    if (!r.hasMore) return { changes, cursor: at };
  }
}
/** The first rows page of a new sheet version: the verdict page comes before it. */
async function afterVerdict(ctx: ConnectorContext<Cfg, unknown>, cursor: string | null = null) {
  const verdict = await connector.listChanges?.(ctx, cursor);
  return connector.listChanges?.(ctx, verdict?.cursor ?? null);
}
const gone = (r: { changes: { ref: string; missing?: boolean }[] }) =>
  r.changes.filter((c) => c.missing).map((c) => c.ref);

describe('linked refs the sheet lost', () => {
  const linked = ['A0', 'A1', 'A2', 'A3', 'Z9'];

  it('lists them as missing after the rows, and nothing on the same file again (rule 3)', async () => {
    const { ctx } = harness(sheet(3), { linked });
    const run = await drain(ctx, null);
    expect(gone(run)).toEqual(['A3', 'Z9']);
    expect(run.cursor).toMatch(/^c1:done::/);
    expect((await drain(ctx, run.cursor)).changes).toEqual([]);
  });

  it('removes nothing from an empty sheet, and logs it (rule 5)', async () => {
    const { ctx, logs } = harness('Id,Name', { linked });
    expect(gone(await drain(ctx, null))).toEqual([]);
    expect(logs).toContainEqual({
      event: 'csv_empty_sheet',
      data: { code: 'CSV_EMPTY_SHEET', linked: 5 },
    });
  });

  it('removes nothing when no linked ref is in the sheet, and logs it (rule 6)', async () => {
    const { ctx, logs } = harness('Id,Name\nQ1,x', { linked });
    expect(gone(await drain(ctx, null))).toEqual([]);
    expect(logs).toContainEqual({
      event: 'csv_no_linked_match',
      data: { code: 'CSV_NO_LINKED_MATCH', linked: 5 },
    });
  });

  it('pages 200 at a time, and restarts at the rows when the file changes in the gone phase (rule 8)', async () => {
    const many = Array.from({ length: 450 }, (_, i) => `G${String(i).padStart(3, '0')}`);
    let body = sheet(2);
    const { ctx } = harness(() => body, { linked: ['A0', ...many] });
    const rows = await afterVerdict(ctx);
    expect(rows?.cursor).toMatch(/^c1:gone::/);
    const first = await connector.listChanges?.(ctx, rows?.cursor ?? null);
    expect(first?.changes).toHaveLength(200);
    expect(first?.cursor).toMatch(/^c1:gone:[\w-]+:/);
    body = sheet(2, '\nA9,New,n@x.co');
    const after = await afterVerdict(ctx, first?.cursor ?? null);
    expect(after?.changes.map((c) => c.ref)).toEqual(['A0', 'A1', 'A9']);
    expect(gone(after ?? { changes: [] })).toEqual([]);
  });

  it('reads a legacy cursor as rows, and a finished one reaches the gone phase once (rule 11)', async () => {
    const { ctx } = harness(sheet(3), { linked });
    const hash = (await connector.listChanges?.(ctx, null))?.cursor.split(':')[3];
    const mid = await connector.listChanges?.(ctx, `1:${hash}`);
    expect(await drain(ctx, `c1:done::${hash}`)).toMatchObject({ changes: [] });
    expect(mid?.changes.map((c) => c.ref)).toEqual(['A1', 'A2']);
    const finished = await drain(ctx, `3:${hash}`);
    expect(gone(finished)).toEqual(['A3', 'Z9']);
    expect(gone(await drain(ctx, finished.cursor))).toEqual([]);
  });

  it('decides the overlap before the rows create passes, and keeps the verdict in the cursor (M2)', async () => {
    const live = ['A0', 'A1'];
    const { ctx, logs } = harness('Id,Name\nQ1,x\nQ2,y', { linked: live });
    const rows = await afterVerdict(ctx);
    expect(rows?.cursor).toMatch(/^c1:done::[0-9a-f]+:s$/);
    expect(rows?.note).toMatch(/^CSV_NO_LINKED_MATCH/);
    live.push('Q1', 'Q2'); // what auto-create adds while the rows are applied
    expect(gone(await drain(ctx, rows?.cursor ?? null))).toEqual([]);
    expect(logs.filter((l) => l.event === 'csv_no_linked_match')).toHaveLength(1);
  });

  it('keeps the no-match verdict across sheet versions, and an empty sheet only for its version (M2)', async () => {
    const live = ['A0', 'A1'];
    let body = 'Id,Name\nQ1,x';
    const { ctx } = harness(() => body, { linked: live });
    const first = await afterVerdict(ctx);
    expect(first?.note).toBe(
      "CSV_NO_LINKED_MATCH: Removals stay paused until the connection's source settings or mapping change.",
    );
    live.push('Q1'); // created by the wrong sheet
    body = 'Id,Name\nQ1,x\nQ2,y';
    const next = await connector.listChanges?.(ctx, first?.cursor ?? null);
    expect(next?.changes.map((c) => c.ref)).toEqual(['Q1', 'Q2']);
    expect(next?.cursor).toMatch(/^c1:done::[0-9a-f]+:s$/);
    expect(next?.note).toMatch(/^CSV_NO_LINKED_MATCH/);
    expect(gone(await drain(ctx, next?.cursor ?? null))).toEqual([]);
    const empty = harness('Id,Name', { linked: ['A0', 'A1'] });
    const e = await afterVerdict(empty.ctx);
    expect(e?.note).toMatch(/^CSV_EMPTY_SHEET/);
    const fixed = harness(sheet(1), { linked: ['A0', 'A1'] });
    expect(gone(await drain(fixed.ctx, e?.cursor ?? null))).toEqual(['A1']);
  });

  it('stores the verdict on a page of its own before any row is listed (R1)', async () => {
    const wrong = harness('Id,Name\nQ1,x\nQ2,y', { linked: ['A0', 'A1'] });
    const verdict = await connector.listChanges?.(wrong.ctx, null);
    expect(verdict).toMatchObject({ changes: [], hasMore: true });
    expect(verdict?.cursor).toMatch(/^c1:rows:0:[0-9a-f]+:s$/);
    const ok = harness(sheet(2), { linked: ['A0', 'A1'] });
    const go = await connector.listChanges?.(ok.ctx, null);
    expect(go).toMatchObject({ changes: [], hasMore: true });
    expect(go?.cursor).toMatch(/^c1:rows:0:[0-9a-f]+:g$/);
    const empty = harness('Id,Name', { linked: ['A0'] });
    expect((await connector.listChanges?.(empty.ctx, null))?.cursor).toMatch(/:e$/);
    // the rows then start from the stored verdict, and a rerun from it decides nothing again
    const rows = await connector.listChanges?.(wrong.ctx, verdict?.cursor ?? null);
    expect(rows?.changes.map((c) => c.ref)).toEqual(['Q1', 'Q2']);
    expect(wrong.logs.filter((l) => l.event === 'csv_no_linked_match')).toHaveLength(1);
  });

  it('reads a cursor of three fields as undecided and checks at the end (M2)', async () => {
    const live = ['A0', 'A1'];
    const { ctx } = harness('Id,Name\nQ1,x', { linked: live });
    const hash = (await connector.listChanges?.(ctx, null))?.cursor.split(':')[3];
    live.push('Q1');
    expect(gone(await drain(ctx, `c1:gone::${hash}`))).toEqual(['A0', 'A1']);
    expect((await drain(ctx, `c1:gone::${hash}:x`)).cursor).toMatch(/^c1:(done|gone)/);
  });

  it('removes nothing when a row is shorter than the ID column (L5)', async () => {
    const { ctx, logs } = harness('Name,Id\nx,A0\ny', { linked });
    const run = await drain(ctx, null);
    expect(gone(run)).toEqual([]);
    expect(run.cursor).toMatch(/^c1:done::/);
    expect(logs).toContainEqual({
      event: 'csv_row_short',
      data: { code: 'CSV_ROW_SHORT', rows: 1 },
    });
  });

  it('compares linked refs and sheet ids trimmed (L6)', async () => {
    const { ctx } = harness(sheet(3), { linked: [' A0', 'A1 ', 'A9'] });
    expect(gone(await drain(ctx, null))).toEqual(['A9']);
  });

  it('reports how many removals remain with each page (L3)', async () => {
    const many = Array.from({ length: 450 }, (_, i) => `G${String(i).padStart(3, '0')}`);
    const { ctx } = harness(sheet(2), { linked: ['A0', ...many] });
    const rows = await afterVerdict(ctx);
    const first = await connector.listChanges?.(ctx, rows?.cursor ?? null);
    expect(first?.missingTotal).toBe(450);
    const second = await connector.listChanges?.(ctx, first?.cursor ?? null);
    expect(second?.missingTotal).toBe(250);
  });

  it('never removes an id whose first, duplicated row is present (rule 12)', async () => {
    const { ctx } = harness('Id,Name\nA0,One\nA0,Dup\nA1,Two', { linked: ['A0', 'A1', 'B7'] });
    expect(gone(await drain(ctx, null))).toEqual(['B7']);
  });
});

describe('fetchRecord and test', () => {
  it('finds a row by ID, or reports it gone', async () => {
    const { ctx } = harness(sheet(3));
    expect(await connector.fetchRecord(ctx, 'A1')).toEqual({
      status: 'ok',
      record: { Id: 'A1', Name: 'Name 1', Email: 'n1@x.co' },
    });
    expect(await connector.fetchRecord(ctx, 'ZZ')).toEqual({ status: 'not_found' });
  });

  it('reports the row count and the columns', async () => {
    const { ctx } = harness(sheet(3));
    expect(await connector.test?.(ctx)).toEqual({
      ok: true,
      detail: '3 rows. Columns: Id, Name, Email',
    });
    const wide = harness(`Id,${Array.from({ length: 11 }, (_, i) => `C${i}`).join(',')}\nA1`);
    expect((await connector.test?.(wide.ctx))?.detail).toBe(
      '1 rows. Columns: Id, C0, C1, C2, C3, C4, C5, C6, …',
    );
  });

  it('never fetches anything but the configured link', async () => {
    const { ctx, calls } = harness(sheet(2));
    await connector.listChanges?.(ctx, null);
    await connector.fetchRecord(ctx, 'A0');
    expect(new Set(calls)).toEqual(new Set([URL_]));
  });
});

describe('mapping through the shared core', () => {
  it('a header becomes a pointer, so the import plan applies unchanged', async () => {
    const { ctx } = harness('Id,Member Name,a/b\nA1,Maya,x');
    const r = await connector.listChanges?.(ctx, null);
    const record = r?.changes[0]?.record ?? {};
    const out = applyMapping({ name: { from: '/Member Name' }, odd: { from: '/a~1b' } }, record);
    expect(out).toEqual({ name: 'Maya', odd: 'x' });
  });
});

describe('skipRemovals', () => {
  it('moves a cursor at its removals to done, keeping hash and check', () => {
    expect(connector.skipRemovals?.('c1:gone:YQ:abc:g')).toBe('c1:done::abc:g');
    expect(connector.skipRemovals?.('c1:gone::abc')).toBe('c1:done::abc');
  });

  it('returns null for any other cursor', () => {
    expect(connector.skipRemovals?.(null)).toBeNull();
    expect(connector.skipRemovals?.('c1:rows:3:abc')).toBeNull();
  });
});
