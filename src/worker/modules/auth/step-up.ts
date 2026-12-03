import type { Context } from 'hono';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readCookie } from './cookies.ts';
import { resolveSession } from './sessions.ts';

/** Who the browser is signed in as when a step-up starts; undefined with no live session. */
export async function heldStepUpUser(c: Context<AppBindings>, ctx: ServiceContext) {
  const held = readCookie(c, SESSION_COOKIE);
  const session = held ? await resolveSession(c.env, ctx.clock, held) : null;
  return session ? { userId: session.userId, amr: session.amr } : undefined;
}
