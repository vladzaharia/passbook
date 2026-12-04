import { env } from 'cloudflare:test';

/** A siteverify answer a route accepts: this site's hostname and the route's widget action. */
export const siteverifyPass = (action: string, success = true): Response =>
  Response.json({ success, hostname: new URL(env.PUBLIC_BASE_URL).hostname, action });
