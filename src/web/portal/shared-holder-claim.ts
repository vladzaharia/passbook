import { SharedHandoffSchema } from '@/shared/contracts/shared-sun-capture.ts';
import type { SharedCapture } from '../scan/input/shared-sun-capture.ts';
import { claimCard } from './holder-api.ts';

export function handoverPacket(value: string) {
  if (value.length > 512) return null;
  try {
    const packet = SharedHandoffSchema.safeParse(JSON.parse(value));
    return packet.success &&
      packet.data.intent.expiresAt > Date.now() &&
      packet.data.intent.expiresAt - Date.now() <= 300_000
      ? packet.data
      : null;
  } catch {
    // A malformed private packet must not become an ordinary handoff.
    return null;
  }
}

export async function claimSharedCard(
  passId: string,
  userId: string,
  value: string,
  reader: SharedCapture | undefined,
  signal: AbortSignal,
) {
  const packet = handoverPacket(value);
  if (!packet || !reader?.available() || signal.aborted) throw new Error('Check your handoff.');
  const sealed = await reader.capture(packet.intent, signal);
  if (signal.aborted || !reader.available() || packet.intent.expiresAt <= Date.now())
    throw new Error('Check your handoff.');
  const proof = { intent: packet.intent, sealed };
  const submit = () => claimCard(passId, userId, packet.handoff, signal, proof);
  return submit().catch((error: unknown) => {
    if (signal.aborted || !reader.available() || (error as { status?: unknown })?.status !== 0)
      throw error;
    return submit();
  });
}
