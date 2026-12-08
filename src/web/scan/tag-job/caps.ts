import {
  TagDeviceReportSchema,
  type TagWriteSource,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TAG_HOLD_FEATURE } from '../../../shared/contracts/nfc-tag-writes.ts';
import {
  READER_HOLD_FEATURE,
  type ReaderState,
  transportAllows,
} from '../../../shared/contracts/reader-bridge.ts';
import type { NativeScannerCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { TAG_PROGRAM_FEATURE } from '../../../shared/contracts/tag-program-bridge.ts';
import { ApiError } from '../../lib/errors.ts';

/** Everything the bridge advertises that decides what this device can write. */
export interface BridgeView {
  /** The shell's `features` list. */
  features(): readonly string[];
  native(): NativeScannerCapabilities | undefined;
  /** The bridge's readers; only `ready` ones count (a reader showing a card is busy). */
  readers(): readonly ReaderState[];
  /** A browser that writes with `NDEFReader`, with no shell. */
  webNfc(): boolean;
  /** Calls back on any capability, feature or reader change. Returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

/** The shell lifts the zero-key refusal for one server-named frame; only then may this device key (`blank-keying.md` §5). */
export const TAG_BLANK_LIFT_FEATURE = 'tagBlankLift';

/** How often the device reports again, whatever changed (design §2.2). */
export const CAPS_INTERVAL_MS = 5 * 60_000;
const MAX_SOURCES = 8;

const TRANSPORT = { usb: 'usb', bluetooth: 'bluetooth', 'web-bluetooth': null } as const;

/** The write capability this device offers now, in the contract's shape. */
export function buildCaps(view: BridgeView): { tagWrite: { sources: TagWriteSource[] } } {
  const features = view.features();
  const native = view.native();
  const has = (f: string) => features.includes(f);
  const sources: TagWriteSource[] = [];
  if (native?.nfc.available && native.nfc.formats.includes('tag-write')) {
    const verified = has(TAG_HOLD_FEATURE);
    const program = has(TAG_PROGRAM_FEATURE) && verified;
    sources.push({
      source: 'builtin',
      transport: 'nfc',
      tiers: program ? ['basic', 'link', 'secure'] : ['basic', 'link'],
      lockable: verified,
      program,
      holdVerified: verified,
      ...(program && has(TAG_BLANK_LIFT_FEATURE) ? { keying: true } : {}),
    });
  } else if (!native && view.webNfc()) {
    sources.push({
      source: 'builtin',
      transport: 'web-nfc',
      tiers: ['basic'],
      lockable: false,
      program: false,
      holdVerified: false,
    });
  }
  const verified = has(READER_HOLD_FEATURE);
  for (const r of view.readers()) {
    const transport = TRANSPORT[r.transport];
    if (!transport || r.state !== 'ready' || r.mode === 'keyboard') continue;
    if (!transportAllows('write', transport)) continue;
    const program =
      verified &&
      r.passThrough &&
      has(TAG_PROGRAM_FEATURE) &&
      transportAllows('program', transport);
    sources.push({
      source: 'reader',
      transport,
      model: r.model,
      tiers: program ? ['basic', 'link', 'secure'] : ['basic', 'link'],
      lockable: verified && r.passThrough,
      program,
      holdVerified: verified,
      ...(program && has(TAG_BLANK_LIFT_FEATURE) && transportAllows('key', transport)
        ? { keying: true }
        : {}),
    });
  }
  return { tagWrite: { sources: sources.slice(0, MAX_SOURCES) } };
}

export interface CapsReporterDeps {
  view: BridgeView;
  put(body: ReturnType<typeof buildCaps>, o: { signal: AbortSignal }): Promise<unknown>;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
}

/**
 * Reports on start, on a bridge change that alters the report, and every 5 min. A `404` from an older
 * Worker is silent; any other failure is retried by the next change or tick.
 */
export function startCapsReporter(deps: CapsReporterDeps): () => void {
  const every = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stop = deps.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  let ac: AbortController | null = null;
  let last = '';
  let disposed = false;
  const report = (force: boolean) => {
    const body = TagDeviceReportSchema.parse(buildCaps(deps.view));
    const key = JSON.stringify(body);
    if (!force && key === last) return;
    last = key;
    ac?.abort();
    const own = new AbortController();
    ac = own;
    deps.put(body, { signal: own.signal }).catch((error: unknown) => {
      if (disposed || own.signal.aborted) return;
      last = '';
      if (error instanceof ApiError && error.status === 404) return;
      // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
      console.info('scan.tag_job.caps_failed');
    });
  };
  report(true);
  const off = deps.view.subscribe(() => report(false));
  const timer = every(() => report(true), CAPS_INTERVAL_MS);
  return () => {
    disposed = true;
    ac?.abort();
    off();
    stop(timer);
  };
}
