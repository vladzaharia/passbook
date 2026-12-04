import { watch } from './state.ts';

const FLUSH_MS = 10_000;

/** Sends the kiosk's in-memory queue before a reload; logs the count a failed, offline or slow flush drops. */
export async function flushKiosk(wait: (ms: number) => Promise<void>): Promise<void> {
  if (!watch.flush) return;
  const flushed = await Promise.race([
    watch.flush().then(
      () => true,
      () => false,
    ),
    wait(FLUSH_MS).then(() => false),
  ]);
  const left = flushed ? 0 : ((await watch.pending?.().catch(() => 0)) ?? 0);
  if (left > 0)
    // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code, a count only
    console.warn('scan.switch.kiosk_reads_dropped', { count: left });
}
