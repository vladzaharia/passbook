import type { Context, MiddlewareHandler } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { AppError, NotFoundError, problemResponse, toProblem } from '../../platform/errors.ts';
import { requestTheme } from '../../ssr/head.ts';
import { nativeRefusalPage } from './native-pages.ts';

/**
 * The native refusal page for a thrown error: no link to web sign-in, no cookie, the error's own
 * status, and `Retry-After` when the error carries one. Logged with its stable code, never its input.
 */
export function nativeErrorResponse(c: Context<AppBindings>, error: unknown): Response {
  const problem = toProblem(error, c.var.requestId);
  // Only the code and the error's name: a validation error's messages can echo what the caller sent.
  const fields = {
    code: problem.code,
    route: c.req.routePath,
    ...(error instanceof AppError
      ? { error }
      : { errorName: error instanceof Error ? error.name : 'unknown' }),
  };
  if (problem.status >= 500) c.var.log?.error('auth.native_failed', fields);
  else c.var.log?.warn('auth.native_failed', fields);
  const page = nativeRefusalPage(
    c.var.nonce,
    problem.status >= 500 || problem.status === 429 ? 'NATIVE_UNAVAILABLE' : 'NATIVE_CODE_INVALID',
    requestTheme(c),
  );
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  const retry = problemResponse(error, c.var.requestId).headers.get('retry-after');
  if (retry) headers.set('retry-after', retry);
  return new Response(page.html, { status: problem.status, headers });
}

/**
 * Mounted once on `/native/*`: whatever a native route throws (rate limit, validation, a bug) ends in
 * the native refusal page instead of the generic error page, which links to web sign-in.
 */
export const nativeGuard: MiddlewareHandler<AppBindings> = async (c, next) => {
  try {
    await next();
  } catch (error) {
    c.res = undefined;
    c.res = nativeErrorResponse(c, error);
    return;
  }
  if (c.error) {
    const response = nativeErrorResponse(c, c.error);
    c.error = undefined;
    c.res = undefined;
    c.res = response;
  }
};

/** Registered after the native routes: whatever is left under `/auth/native/` is not a route. */
export const nativeFallback: MiddlewareHandler<AppBindings> = () => {
  throw new NotFoundError();
};
