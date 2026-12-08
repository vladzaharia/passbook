import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

const SCAN_INPUTS_MIGRATION = '0611_scan_inputs.sql';

const queries = () => {
  const found = (
    env as unknown as { TEST_MIGRATIONS: { name: string; queries: string[] }[] }
  ).TEST_MIGRATIONS.find((m) => m.name === SCAN_INPUTS_MIGRATION);
  if (!found) throw new Error(`${SCAN_INPUTS_MIGRATION} is not among the test migrations`);
  return found.queries;
};

let kit: ScanKit;
beforeEach(async () => {
  kit = await setupScanKit();
});

/** A scanner with its session and device row, the stored JSON as an older Worker wrote it. */
async function device(settings: object, overrides: object, nfcReader: object | null) {
  const id = (await kit.scanner()).id;
  await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
    JSON.stringify(settings),
    id,
  ]);
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
     SELECT 'ss-' || id, org_id, mode, 'Door', 'active', settings, time_zone, 1, 1 FROM scanners WHERE id = ?`,
    [id],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, overrides, nfc_reader)
     SELECT id, 'ss-' || id, org_id, mode, ?, ? FROM scanners WHERE id = ?`,
    [JSON.stringify(overrides), nfcReader ? JSON.stringify(nfcReader) : null, id],
  );
  return id;
}

async function stored(id: string) {
  const row = await first<{ s: string; ss: string; o: string; r: string | null }>(
    kit.env.DB,
    `SELECT sc.settings AS s, ss.settings AS ss, d.overrides AS o, d.nfc_reader AS r
       FROM scanners sc JOIN scanning_devices d ON d.scanner_id = sc.id
       JOIN scanning_sessions ss ON ss.id = d.session_id WHERE sc.id = ?`,
    [id],
  );
  if (!row) throw new Error('row missing');
  return {
    scanner: JSON.parse(row.s),
    session: JSON.parse(row.ss),
    overrides: JSON.parse(row.o),
    nfcReader: row.r ? JSON.parse(row.r) : null,
  };
}

describe(SCAN_INPUTS_MIGRATION, () => {
  it('keeps reader everywhere and never turns an input off for it', async () => {
    const ids = [];
    for (const reader of ['none', 'barcode', 'nfc'])
      ids.push(await device({ reader, camera: 'off', lookup: true }, { reader }, null));
    for (const q of queries()) await run(kit.env.DB, q);
    for (const [n, id] of ids.entries()) {
      const reader = ['none', 'barcode', 'nfc'][n];
      const s = await stored(id);
      expect(s.scanner).toEqual({ reader, camera: 'off', lookup: true });
      expect(s.session).toEqual(s.scanner);
      expect(s.overrides).toEqual({ reader });
    }
  });

  it('turns a Staff device reader set to not use into inputs.nfcExternal off, keeping use', async () => {
    const reader = { use: false, model: 'any', connection: 'auto' };
    const off = await device({}, { inputs: { nfc: 'off' } }, reader);
    const on = await device({}, {}, { ...reader, use: true });
    const unset = await device({}, {}, null);
    for (const q of queries()) await run(kit.env.DB, q);
    expect((await stored(off)).overrides).toEqual({ inputs: { nfc: 'off', nfcExternal: 'off' } });
    expect((await stored(off)).nfcReader).toEqual(reader);
    expect((await stored(on)).overrides).toEqual({});
    expect((await stored(unset)).overrides).toEqual({});
  });
});
