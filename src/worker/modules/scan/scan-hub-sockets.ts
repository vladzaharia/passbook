import type { ServiceContext } from '../../platform/service-context.ts';
import { liveRecipient } from './live-auth.ts';
import { socketAttachment } from './scan-hub-support.ts';

/** Close the sockets whose grant ended or whose recipient no longer reads; the expiries of the rest. */
export async function closeStaleSockets(
  ctx: ServiceContext,
  sockets: WebSocket[],
): Promise<number[]> {
  const expiries: number[] = [];
  for (const socket of sockets) {
    const attachment = await socketAttachment(ctx, socket);
    if (
      !attachment ||
      attachment.expiresAt <= ctx.clock.now() ||
      !(await liveRecipient(ctx, attachment))
    )
      socket.close(4401, 'Reconnect');
    else expiries.push(attachment.expiresAt);
  }
  return expiries;
}
