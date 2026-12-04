import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { guardLinkedOutlet } from './linked-delivery.ts';

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};

/**
 * A linked staff badge pass spends its one use only on an explicit POST from this page. A GET or HEAD
 * of the link (a mail scanner, a preview, a prefetch) shows the button and spends nothing. Null for
 * any other pass or method: the caller serves as before.
 */
export async function linkedConfirmPage(
  ctx: ServiceContext,
  c: Context<AppBindings>,
  pass: { id: string; linkGeneration: number },
  label: string,
): Promise<Response | null> {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return null;
  if (!(await guardLinkedOutlet(ctx, pass, 'withhold')).linked) return null;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${label}</title></head><body><form method="post"><button type="submit">${label}</button></form></body></html>`;
  return new Response(html, { headers: HEADERS });
}
