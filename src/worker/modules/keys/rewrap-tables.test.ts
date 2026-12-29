import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { packedEnvelopeColumns } from './packed-scan-test-fixtures.ts';
import { moveRows, selectEnvelopes } from './repo-rewrap.ts';
import { CAPTURE_TABLE, ENVELOPE_TABLES, PLACES, R2_BACKED } from './rewrap-tables.ts';
import { CUSTODY_SITE, SITES } from './rewrap-test-sites.ts';

const db = (env as unknown as { DB: D1Database }).DB;
const FOUR = ['kek_version', 'iv', 'wrapped_dek', 'ciphertext'];

describe('the envelope registry', () => {
  it('lists every table with an envelope in its columns, and nothing else', async () => {
    const tables = await all<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
    );
    const found: string[] = [];
    for (const { name } of tables) {
      const columns = await all<{ name: string }>(db, `PRAGMA table_info("${name}")`);
      const names = new Set(columns.map((c) => c.name));
      const four = FOUR.filter(
        (c) => c !== 'ciphertext' || !(R2_BACKED as readonly string[]).includes(name),
      ).map((c) => (name === 'wallet_provider_accounts' ? `hmac_${c}` : c));
      if (four.every((c) => names.has(c))) found.push(name);
    }
    // A new table with an envelope fails here until it has an entry (and an AAD) in rewrap-tables.ts.
    expect(found.sort()).toEqual(PLACES.map((p) => p.table).sort());
    expect(ENVELOPE_TABLES).toEqual([...PLACES.map((p) => p.table), CAPTURE_TABLE]);
  });

  it('has statements that compile on every table (a trigger or column that changed fails here)', async () => {
    const wrapped = new Uint8Array(60);
    for (const { table } of PLACES) {
      expect(await selectEnvelopes(db, table, null, 2, 1), table).toEqual([]);
      expect(
        await moveRows(db, {
          table,
          moves: [{ pk: 'none', kek: 1, wrapped, nextKek: 2, nextWrapped: wrapped }],
        }),
        table,
      ).toBe(0);
    }
    expect(
      await moveRows(db, {
        table: 'captured_emails',
        moves: [
          {
            pk: 'none',
            html: { from: 'enc1:1.a.b.', to: 'enc1:2.a.c.' },
            text: { from: '', to: '' },
          },
        ],
      }),
    ).toBe(0);
  });

  it('finds no packed envelope outside the registry, and the scan finds one that is there', async () => {
    expect(await packedEnvelopeColumns(db)).toEqual([]);
    await run(db, 'CREATE TABLE decoy_packed (a TEXT, b BLOB, c INTEGER)');
    try {
      await run(
        db,
        "INSERT INTO decoy_packed (a, b, c) VALUES ('plain', CAST('sc1.abc' AS BLOB), 1)",
      );
      expect(await packedEnvelopeColumns(db)).toEqual(['decoy_packed.b']);
      await run(db, "UPDATE decoy_packed SET a = 'enc1:2.x.y.z'");
      expect(await packedEnvelopeColumns(db)).toEqual(['decoy_packed.a', 'decoy_packed.b']);
    } finally {
      await run(db, 'DROP TABLE decoy_packed');
    }
  });
});

/** The calls that seal a value: where a token or secret becomes an envelope, and which places hold it. */
const NAMES = ['encryptSecret', 'sealBody', 'sealToken', 'issueToken', 'sealPart', 'sealStatement'];

/** Strips comments, then counts `name(` calls (a definition is not a call). */
function callSites(text: string): Record<string, number> {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const out: Record<string, number> = {};
  for (const name of NAMES) {
    const n = (
      code.match(new RegExp(`(?<!function\\s)(?<!async function\\s)\\b${name}\\(`, 'g')) ?? []
    ).length;
    if (n > 0) out[name] = n;
  }
  return out;
}

/** What differs between the counted call sites and the expected ones, one line each. */
function siteDifferences(
  observed: Record<string, Record<string, number>>,
  expected: typeof SITES,
): string[] {
  const out: string[] = [];
  for (const file of new Set([...Object.keys(observed), ...Object.keys(expected)])) {
    const have = observed[file] ?? {};
    const want = expected[file]?.calls ?? {};
    for (const name of new Set([...Object.keys(have), ...Object.keys(want)]))
      if ((have[name] ?? 0) !== (want[name] ?? 0))
        out.push(`${file}: ${name} called ${have[name] ?? 0} times, expected ${want[name] ?? 0}`);
  }
  return out;
}

describe('every call that seals a value', () => {
  const sources = import.meta.glob(
    ['../../**/*.ts', '!../../**/*.test.ts', '!../../**/*fixtures.ts', '!../../**/test-kit.ts'],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>;
  // Glob keys are relative to this directory: `./x` is modules/keys/x, `../x` is modules/x, `../../x` is src/worker/x.
  const key = (file: string) =>
    file.startsWith('./')
      ? `modules/keys/${file.slice(2)}`
      : file.startsWith('../../')
        ? file.slice(6)
        : `modules/${file.slice(3)}`;
  const observed: Record<string, Record<string, number>> = {};
  for (const [file, text] of Object.entries(sources)) {
    const calls = callSites(text);
    if (Object.keys(calls).length > 0 && !file.endsWith('platform/crypto.ts'))
      observed[key(file)] = calls;
  }
  const real = Object.fromEntries(Object.entries(observed));

  it('is counted per call site, not per file', () => {
    expect(Object.keys(observed).length).toBeGreaterThan(20);
    expect(siteDifferences(real, SITES)).toEqual([]);
  });

  it('fails for a new call in a file that is listed, and for one in a file that is not', () => {
    const file = 'modules/sandbox/captured-body.ts';
    const text = Object.entries(sources).find(([f]) => key(f) === file)?.[1] ?? '';
    const added = { ...real, [file]: callSites(`${text}\nawait encryptSecret(ring, 'x', 'y');`) };
    expect(siteDifferences(added, SITES)).toEqual([
      `${file}: encryptSecret called 2 times, expected 1`,
    ]);
    expect(siteDifferences({ ...real, 'modules/new/thing.ts': { sealBody: 1 } }, SITES)).toEqual([
      'modules/new/thing.ts: sealBody called 1 times, expected 0',
    ]);
    // A definition and a comment are not calls.
    expect(
      callSites('// encryptSecret(a)\nexport async function sealBody(a) {}\n/* issueToken(x) */'),
    ).toEqual({});
  });

  it('writes only places the job moves', () => {
    for (const [file, site] of Object.entries(SITES))
      if (site.tables === 'carrier_seals') expect(file).toBe(CUSTODY_SITE);
      else if (site.tables !== 'ephemeral')
        for (const table of site.tables)
          expect(ENVELOPE_TABLES, `${file}: ${table}`).toContain(table);
  });
});
