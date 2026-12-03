/** Local stand-in for Cloudflare's siteverify with the always-pass test secret: an empty token fails, any other passes. */
export function mockTurnstile(request: Request): Promise<Response> | null {
  const url = new URL(request.url);
  if (request.method !== 'POST' || url.pathname !== '/turnstile/v0/siteverify') return null;
  return request.formData().then((form) => {
    const token = form.get('response');
    const ok = typeof token === 'string' && token.length > 0;
    console.log(`mock turnstile siteverify success=${ok}`);
    return Response.json(
      ok
        ? {
            success: true,
            challenge_ts: new Date().toISOString(),
            hostname: 'example.com',
            'error-codes': [],
            action: '',
            cdata: '',
          }
        : { success: false, 'error-codes': ['missing-input-response'] },
    );
  });
}
