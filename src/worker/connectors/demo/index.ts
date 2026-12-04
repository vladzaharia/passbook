import { CONNECTOR_NAME } from '../../../shared/copy/connectors.ts';
import { localDate } from '../../../shared/zoned.ts';
import { RECORDS_OBJECT } from '../lib/objects.ts';
import {
  type ConnectorDefinition,
  ConnectorError,
  declareCapabilities,
  type ListWindow,
} from '../types.ts';
import { type Config, config, DEFAULT_ANCHOR } from './config.ts';
import { buildClassic, CLASSIC_FIELDS, classicRef } from './datasets/classic.ts';
import { buildRecord, DATASET_DEFS, indexOf, refOf } from './datasets/index.ts';

const CLASSIC_PAGE = 10;

/** Every field any dataset can emit, so the mapping UI has names before a dataset is chosen. */
const outputFields = Object.assign(
  {},
  CLASSIC_FIELDS,
  ...Object.values(DATASET_DEFS).map((d) => d.fields),
);

function layout(c: Config) {
  if (c.dataset === 'classic') {
    return {
      page: CLASSIC_PAGE,
      refOf: classicRef,
      indexOf: (ref: string) => {
        const m = /^m-(\d+)$/.exec(ref);
        const n = m ? Number(m[1]) : 0;
        return n > 0 && classicRef(n) === ref ? n : null;
      },
      build: (i: number) => {
        const built = buildClassic(c, classicRef(i));
        // Only this failure touches classic records, so every other config stays byte-identical to v1.
        if (c.fail === 'bad_records' && i % 20 === 0) {
          built.record.memberName = '';
          built.record.memberId = '';
        }
        return built;
      },
    };
  }
  const def = DATASET_DEFS[c.dataset];
  return {
    page: def.pageSize,
    refOf: (i: number) => refOf(def, i),
    indexOf: (ref: string) => indexOf(def, ref),
    build: (i: number) => buildRecord(def, c, i),
  };
}

function refs(c: Config): string[] {
  const { refOf: toRef } = layout(c);
  return Array.from({ length: c.count }, (_, i) => toRef(i + 1));
}

const HOUR_MS = 3_600_000;

/** When record `index` happened upstream: hourly from the anchor day. Not a record field, so goldens hold. */
export function stampOf(c: Config, index: number): number {
  return Date.parse(`${c.anchor ?? DEFAULT_ANCHOR}T00:00:00Z`) + index * HOUR_MS;
}

function maybeFail(c: Config): void {
  if (c.fail === 'auth') throw new ConnectorError('AUTH', { permanent: true, httpStatus: 401 });
  if (c.fail === 'forbidden') {
    throw new ConnectorError('FORBIDDEN', { permanent: true, httpStatus: 403 });
  }
  if (c.fail === 'timeout') throw new ConnectorError('TIMEOUT');
  if (c.fail === 'upstream') throw new ConnectorError('UPSTREAM', { httpStatus: 503 });
  if (c.fail === 'rate_limited') {
    throw new ConnectorError('RATE_LIMITED', { httpStatus: 429, retryAfterMs: 60_000 });
  }
}

/** Cursor is `<revision>:<offset>`. A cursor from an older revision restarts the listing. */
function parseCursor(cursor: string | null, revision: number): number {
  const match = cursor ? /^(\d+):(\d+)$/.exec(cursor) : null;
  if (!match || Number(match[1]) !== revision) return 0;
  return Number(match[2]);
}

/** Deterministic fake upstream for local dev, e2e and demos. */
const definition: ConnectorDefinition<Config, undefined> = {
  type: 'demo',
  version: 2,
  displayName: CONNECTOR_NAME.demo,
  description: 'Sample records to try a sync.',
  category: 'try',
  objects: RECORDS_OBJECT,
  order: 10,
  capabilities: declareCapabilities({
    read: { fetch: true, list: true, delta: true, window: true, objects: ['records'] },
    auth: 'none',
  }),
  egress: () => [],
  webhookReferenceMode: 'refs-only',
  configSchema: config,
  fixedConfig: ['dataset'],
  outputFields,
  defaults: { intervalSeconds: 60, maxConcurrency: 4, requestsPerMinute: 600, timeoutMs: 5_000 },

  /** Version 1 had no datasets: it is `classic`. */
  migrate(_old, stored) {
    const parsed = config.safeParse({ ...(stored as object), dataset: 'classic' });
    if (!parsed.success) throw new ConnectorError('CONFIG', { permanent: true });
    return parsed.data;
  },

  /** The org's local date, once at create; an update that leaves it out keeps the stored one. */
  prepareConfig(c, { now, timeZone, previous }) {
    if (c.dataset === 'classic' || c.anchor) return c;
    return { ...c, anchor: previous?.anchor ?? localDate(now, timeZone) };
  },

  async test(ctx) {
    maybeFail(ctx.connection.config);
    return { ok: true, detail: `${ctx.connection.config.count} demo records.` };
  },

  async fetchRecord(ctx, ref) {
    const c = ctx.connection.config;
    maybeFail(c);
    const l = layout(c);
    const index = l.indexOf(ref);
    if (c.missing.includes(ref) || index === null || index > c.count)
      return { status: 'not_found' };
    return { status: 'ok', ...l.build(index) };
  },

  async listChanges(ctx, cursor, window?: ListWindow) {
    const c = ctx.connection.config;
    maybeFail(c);
    const l = layout(c);
    const everything = [
      ...refs(c),
      ...c.missing.filter((m) => !(l.indexOf(m) !== null && (l.indexOf(m) ?? 0) <= c.count)),
    ];
    // A deletion has no date here, so a window never lists one: a backfill only creates and changes.
    const all = window
      ? everything.filter((ref) => {
          const index = l.indexOf(ref);
          if (index === null) return false;
          const at = stampOf(c, index);
          return at >= window.since && at < window.until;
        })
      : everything;
    const offset = parseCursor(cursor, c.revision);
    if (c.fail === 'page_two' && offset > 0)
      throw new ConnectorError('UPSTREAM', { httpStatus: 503 });
    const page = all.slice(offset, offset + l.page);
    const next = Math.min(offset + l.page, all.length);
    return {
      changes: page.map((ref) => {
        if (c.missing.includes(ref)) return { ref, deleted: true };
        const index = l.indexOf(ref) ?? 0;
        return { ref, record: l.build(index).record };
      }),
      cursor: `${c.revision}:${next}`,
      hasMore: next < all.length,
    };
  },
};
export default definition;
