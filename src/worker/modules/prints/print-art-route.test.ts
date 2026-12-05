import { describe, expect, it } from 'vitest';
import { TINY_PNG } from '../passes/pass-test-fixtures.ts';
import { pdfKit } from './pdf-test-fixtures.ts';

const ART = 'print-front.png';

async function artKit() {
  const k = await pdfKit();
  const pass = await k.printPass(undefined, 'holder@example.com', { [ART]: TINY_PNG });
  const other = await k.printPass(undefined, 'other@example.com');
  return { ...k, pass, other, token: await k.tokenOf(pass), otherToken: await k.tokenOf(other) };
}
const holderArt = (k: Awaited<ReturnType<typeof artKit>>, token: string, name = ART) =>
  k.kit.app.request(`https://wallet.test/p/${token}/print/art/${name}`, {}, k.kit.env);

describe('print art routes', () => {
  it('serves the template print art under the holder capability, private and nosniff', async () => {
    const k = await artKit();
    const res = await holderArt(k, k.token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('serves it to staff under the pass guard', async () => {
    const k = await artKit();
    const res = await k.kit.api(`/passes/${k.pass.id}/print/art/${ART}`, {
      headers: k.kit.auth.admin(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('refuses another pass capability, a bad token and a non-print file', async () => {
    const k = await artKit();
    expect((await holderArt(k, k.otherToken)).status).toBe(404);
    expect((await holderArt(k, 'nope-nope-nope')).status).toBe(404);
    expect((await holderArt(k, k.token, 'icon.png')).status).toBe(404);
    expect((await holderArt(k, k.token, 'print-back.png')).status).toBe(404);
  });

  it('stays refused on the public asset path', async () => {
    const k = await artKit();
    const res = await k.kit.app.request(
      `https://wallet.test/p/${k.token}/assets/${ART}`,
      {},
      k.kit.env,
    );
    expect(res.status).toBe(404);
  });
});

describe('holder pdf face and turn', () => {
  it('parses face and turn with the staff contract', async () => {
    const k = await pdfKit();
    const pass = await k.printPass({ schema: 1, size: 'cr80', barcode: 'qr' });
    await k.mint(pass.id);
    const token = await k.tokenOf(pass);
    const get = (q: string) =>
      k.kit.app.request(`https://wallet.test/p/${token}/print/pdf${q}`, {}, k.kit.env);
    for (const q of ['', '?face=front', '?face=back&turn=180']) {
      const res = await get(q);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
    }
    expect((await get('?face=sideways')).status).toBe(422);
  });

  it('refuses the holder PDF when the template keeps printing with staff', async () => {
    const k = await pdfKit();
    const pass = await k.printPass({ schema: 1, size: 'cr80', barcode: 'qr', holder: false });
    const token = await k.tokenOf(pass);
    const res = await k.kit.app.request(`https://wallet.test/p/${token}/print/pdf`, {}, k.kit.env);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('PRINT_STAFF_ONLY');
  });
});
