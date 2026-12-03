import { ALERT_CODES, type AlertRule } from '../../../src/shared/alert-codes.ts';
import { redact } from '../../../src/shared/redact.ts';
import type { Hit } from './types.ts';

const BAD_OUTCOMES = new Set(['exception', 'exceededCpu', 'exceededMemory']);
const MAX_FIELD = 200;

const byCode = new Map<string, AlertRule[]>();
for (const rule of ALERT_CODES) byCode.set(rule.code, [...(byCode.get(rule.code) ?? []), rule]);

// A long line (a stack) may arrive cut short, so its JSON no longer parses: its code is still readable.
const CODE_ONLY = /"code"\s*:\s*"([A-Za-z0-9_.]+)"/;

const asRecord = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
};

/** Allowlisted fields only, redacted, as short strings. */
function pickFields(line: Record<string, unknown>, allowed: readonly string[] | undefined) {
  const picked: Record<string, unknown> = {};
  for (const key of allowed ?? []) if (line[key] !== undefined) picked[key] = line[key];
  const safe = redact(picked) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(safe))
    out[key] = (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, MAX_FIELD);
  return out;
}

/**
 * Matches producer tail items against the alert list. Reads only the script name, timestamp, outcome,
 * exception names and warn/error log entries: never the request or its headers.
 */
export function matchTrace(items: readonly TraceItem[]): Hit[] {
  const hits: Hit[] = [];
  for (const item of items) {
    const worker = item.scriptName ?? 'unknown';
    const at = item.eventTimestamp ?? 0;
    for (const log of item.logs) {
      if (log.level !== 'warn' && log.level !== 'error') continue;
      const first: unknown = Array.isArray(log.message) ? log.message[0] : log.message;
      const codeOnly = typeof first === 'string' ? CODE_ONLY.exec(first)?.[1] : undefined;
      const line = asRecord(first) ?? (codeOnly ? { code: codeOnly } : null);
      const code = line?.code;
      if (!line || typeof code !== 'string') continue;
      const rule = byCode.get(code)?.find((r) => r.worker === worker);
      if (rule) hits.push({ code, worker, at, fields: pickFields(line, rule.fields) });
    }
    if (BAD_OUTCOMES.has(item.outcome)) {
      const rule = byCode.get('TAIL_EXCEPTION')?.[0];
      const name = item.exceptions[0]?.name;
      hits.push({
        code: 'TAIL_EXCEPTION',
        worker,
        at,
        fields: pickFields(
          { script: worker, outcome: item.outcome, exception: name },
          rule?.fields,
        ),
      });
    }
  }
  return hits;
}

export const ruleFor = (code: string, worker: string): AlertRule | undefined =>
  byCode.get(code)?.find((r) => r.worker === worker || r.worker === '*');
