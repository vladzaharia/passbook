import { CHALLENGE_HEADER, verifyChallenge, verifyWebhook } from '@passbook/sdk';

/** A fetch-style handler: Workers, Deno, Bun, or Node behind a Request adapter. */
export async function handle(request: Request): Promise<Response> {
  const body = await request.text();
  try {
    // A new or changed endpoint is challenged first; until it answers, no events arrive.
    if (request.headers.get('x-passbook-event-type') === 'webhook.verify') {
      const answer = await verifyChallenge(
        body,
        request.headers,
        process.env.PASSBOOK_WEBHOOK_SECRET ?? '',
      );
      return new Response('ok', { headers: { [CHALLENGE_HEADER]: answer } });
    }
    const event = await verifyWebhook(
      body,
      request.headers,
      process.env.PASSBOOK_WEBHOOK_SECRET ?? '',
    );
    if (event.type === 'pass.issued') console.log('issued', event.pass.id);
    return new Response('ok');
  } catch {
    return new Response('bad signature', { status: 400 });
  }
}
