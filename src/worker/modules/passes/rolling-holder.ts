import { all, chunk, placeholders } from '../../platform/db.ts';

type Db = D1Database;

/** Only the barcode keys matter here, so the parsed pass.json of any caller fits. */
type BarcodeJson = { barcodes?: unknown; barcode?: unknown };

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
 * Where the static scan code sits in a pass.json: indexes into `barcodes[]`, with -1 for the legacy single
 * `barcode`. Local twin of the matcher BL14 exports from `passes/rolling-emit.ts` (same name, signature and
 * result); swap the import when it lands.
 */
export function scanCodeBarcodeIndexes(json: BarcodeJson, scanCode: string): number[] {
  const out: number[] = [];
  if (Array.isArray(json.barcodes))
    json.barcodes.forEach((b: unknown, i: number) => {
      if (b && typeof b === 'object' && (b as { message?: unknown }).message === scanCode)
        out.push(i);
    });
  const single = json.barcode;
  if (
    single &&
    typeof single === 'object' &&
    (single as { message?: unknown }).message === scanCode
  )
    out.push(-1);
  return out;
}

/** Every string that holds the code loses it, wherever it sits: field values, altText, nfc, userInfo, URLs. */
function redact(value: unknown, code: string): unknown {
  if (typeof value === 'string') return value.includes(code) ? value.split(code).join('') : value;
  if (Array.isArray(value)) return value.map((v) => redact(v, code));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, code)]));
  return value;
}

export interface HolderLog {
  log: { error(event: string, data: Record<string, unknown>): void };
  orgId: string;
}

/**
 * What a holder surface may show of a stored pass.json. A rolling pass never shows the static scan code
 * (D11): its barcode entries are dropped and every other string holding the code is stripped of it. If the
 * code is still there after that, the view is withheld (an empty pass) and `ROLLING_STATIC_BOUND` is logged.
 * Returns `json` itself when the pass does not roll.
 */
export function holderProjection<T extends BarcodeJson>(
  json: T,
  scanCode: string | null,
  rolling: boolean,
  logTo?: HolderLog,
): T {
  if (!rolling || !scanCode) return json;
  const out: BarcodeJson = { ...json };
  const at = scanCodeBarcodeIndexes(json, scanCode);
  if (Array.isArray(json.barcodes)) {
    const kept = json.barcodes.filter((_: unknown, i: number) => !at.includes(i));
    if (kept.length > 0) out.barcodes = kept;
    else delete out.barcodes;
  }
  if (at.includes(-1)) delete out.barcode;
  const redacted = redact(out, scanCode) as T;
  const withheld = JSON.stringify(redacted).includes(scanCode);
  if (!withheld && JSON.stringify(redacted) === JSON.stringify(out)) return redacted;
  // Something other than a barcode carried the code: stripped, or withheld when a key carries it.
  logTo?.log.error('holder.rolling_static_bound', {
    orgId: logTo.orgId,
    code: 'ROLLING_STATIC_BOUND',
  });
  return withheld ? ({} as T) : redacted;
}
