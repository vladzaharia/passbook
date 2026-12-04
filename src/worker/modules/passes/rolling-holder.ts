import type { PassJson } from '../../../passkit/types.ts';
import { all, chunk, placeholders } from '../../platform/db.ts';

type Db = D1Database;

/** The passes among `passIds` that carry a rolling seed: one batched read per 90 ids. */
export async function isRollingPass(db: Db, passIds: readonly string[]): Promise<Set<string>> {
  const rolling = new Set<string>();
  for (const ids of chunk([...new Set(passIds)])) {
    const rows = await all<{ pass_id: string }>(
      db,
      `SELECT pass_id FROM pass_rolling WHERE pass_id IN (${placeholders(ids.length)})`,
      ids,
    );
    for (const row of rows) rolling.add(row.pass_id);
  }
  return rolling;
}

/**
 * Indexes of `json.barcodes` whose message is exactly the scan code.
 * Local twin of the matcher BL14 exports from `passes/rolling-emit.ts`; swap the import when it lands.
 */
export function scanCodeBarcodeIndexes(json: PassJson, scanCode: string | null): number[] {
  if (!scanCode || !Array.isArray(json.barcodes)) return [];
  const hits: number[] = [];
  json.barcodes.forEach((barcode, index) => {
    if (barcode && typeof barcode === 'object' && barcode.message === scanCode) hits.push(index);
  });
  return hits;
}

/**
 * What a holder surface may show of a stored pass.json. A rolling pass never shows the static scan
 * code (D11): its barcode entries are dropped and any other barcode stays. Returns `json` itself
 * when nothing changes, otherwise a copy.
 */
export function holderProjection(
  json: PassJson,
  scanCode: string | null,
  rolling: boolean,
): PassJson {
  if (!rolling || !scanCode) return json;
  const out: PassJson = { ...json };
  const drop = new Set(scanCodeBarcodeIndexes(json, scanCode));
  if (Array.isArray(json.barcodes)) {
    const kept = json.barcodes.filter((_, index) => !drop.has(index));
    if (kept.length > 0) out.barcodes = kept;
    else delete out.barcodes;
  }
  const single: unknown = json.barcode;
  if (
    single &&
    typeof single === 'object' &&
    (single as { message?: unknown }).message === scanCode
  ) {
    delete out.barcode;
  }
  return out;
}
