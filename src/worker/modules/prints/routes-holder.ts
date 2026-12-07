import { PrintPdfQuerySchema } from '../../../shared/contracts/prints.ts';
import { sameOriginOnly } from '../../platform/csrf.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import { RequestInvalid } from '../../platform/errors-problem.ts';
import { createRouter } from '../../platform/openapi.ts';
import { ASSET_MISSES_PER_MINUTE, gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { errorSeen } from '../../ssr/error-response.ts';
import { requestTheme } from '../../ssr/head.ts';
import { renderNotFoundPage } from '../../ssr/pass-page.tsx';
import { PRINT_HEADERS, renderPrintPage } from '../../ssr/print-page.tsx';
import { orgBrandOf } from '../orgs/brand.ts';
import { svc } from '../passes/http.ts';
import { assertPresentable } from '../public/presentable.ts';
import { passForToken } from '../public/service.ts';
import { printPageModel } from './page.ts';
import { printPageScene } from './page-scene.ts';
import { assertHolderMayPrint } from './paper.ts';
import { PDF_HEADERS } from './pdf-headers.ts';
import { openPrintArt, PRINT_ART_HEADERS } from './print-art.ts';
import { linkWriter } from './repo-write.ts';
import { HOLDER_PRINTS_PER_HOUR, mintPrint, refreshActivePrint, voidPrint } from './service.ts';

/**
 * /p/:token/print: the holder's own print, by bearer link. POSTs only, no pass or page is read here:
 * the first POST mints, `reprint` replaces, `void` ends it. A rotated link or a transfer stops them.
 */
export const holderPrintRoutes = createRouter();
holderPrintRoutes.use('/:token/print', sameOriginOnly);
holderPrintRoutes.use('/:token/print/*', sameOriginOnly);
holderPrintRoutes.use('/:token/print', gateMisses(ASSET_MISSES_PER_MINUTE));
holderPrintRoutes.use('/:token/print/*', gateMisses(ASSET_MISSES_PER_MINUTE));
holderPrintRoutes.use('/:token/print', rateLimit('RL_PUBLIC'));
holderPrintRoutes.use('/:token/print/*', rateLimit('RL_PUBLIC'));

/**
 * An unknown, rotated or malformed link is a plain 404 (passForToken throws it). A template whose
 * paper block says `holder: false` refuses every holder change, a void of a staff print included.
 */
async function holderCall(c: Parameters<typeof svc>[0]) {
  const ctx = svc(c);
  const pass = await passForToken(ctx, c.req.param('token') ?? '');
  await assertHolderMayPrint(ctx, pass);
  return { ctx, pass, caller: { writer: linkWriter(pass), limit: HOLDER_PRINTS_PER_HOUR } };
}

const noStore = { 'cache-control': 'private, no-store' };

/** The page: the active print, or a button that makes one by POST. A GET never mints. */
holderPrintRoutes.get('/:token/print', async (c) => {
  const ctx = svc(c);
  const theme = requestTheme(c);
  const token = c.req.param('token') ?? '';
  try {
    const pass = await passForToken(ctx, token);
    await assertPresentable(ctx, pass);
    const brand = await orgBrandOf(ctx, pass.orgId, pass.brandId);
    const model = await printPageModel(ctx, pass, 'holder', brand, true);
    const html = renderPrintPage({
      model,
      scene: await printPageScene(ctx, pass, model),
      audience: 'holder',
      backHref: `/p/${token}`,
      pdfHref: `/p/${token}/print/pdf`,
      assetBase: `/p/${token}/assets/`,
      artBase: `/p/${token}/print/art/`,
      nonce: c.var.nonce,
      brand,
      ...(theme ? { theme } : {}),
    });
    return new Response(html, { headers: PRINT_HEADERS });
  } catch (error) {
    if (error instanceof AppError && error.status === 404)
      return new Response(renderNotFoundPage(c.var.nonce, theme, { ...errorSeen(c) }), {
        status: 404,
        headers: PRINT_HEADERS,
      });
    throw error;
  }
});

holderPrintRoutes.post('/:token/print', async (c) => {
  const call = await holderCall(c);
  await assertPresentable(call.ctx, call.pass);
  const print = await mintPrint(call.ctx, call.caller, call.pass, false);
  return c.json(print, 200, noStore);
});

holderPrintRoutes.post('/:token/print/reprint', async (c) => {
  const call = await holderCall(c);
  await assertPresentable(call.ctx, call.pass);
  return c.json(await mintPrint(call.ctx, call.caller, call.pass, true), 200, noStore);
});

/** The page's Print button: the active print is drawn again, so it matches the pass as it is now. */
holderPrintRoutes.post('/:token/print/drawn', async (c) => {
  const call = await holderCall(c);
  await assertPresentable(call.ctx, call.pass);
  const print = await refreshActivePrint(call.ctx, call.caller.writer, call.pass);
  if (!print) throw new NotFoundError('No active print.', 'PRINT_NOT_FOUND');
  return c.json(print, 200, noStore);
});

holderPrintRoutes.post('/:token/print/void', async (c) => {
  const call = await holderCall(c);
  return c.json(await voidPrint(call.ctx, call.caller, call.pass, 'holder'), 200, noStore);
});

/** The PDF of the holder's active print. A rotated link or a transfer is a 404 before anything is read. */
holderPrintRoutes.get('/:token/print/pdf', async (c) => {
  const ctx = svc(c);
  const pass = await passForToken(ctx, c.req.param('token') ?? '');
  await assertPresentable(ctx, pass);
  await assertHolderMayPrint(ctx, pass);
  const parsed = PrintPdfQuerySchema.safeParse(c.req.query());
  if (!parsed.success) throw new RequestInvalid(parsed.error);
  const { face, turn } = parsed.data;
  // The only writes on this GET are idempotent cache fills: the print's drawn-from version and hash (the same
  // values on a repeat) and the R2 copy, which a hit serves without drawing again.
  const pdf = await (await import('./pdf-service.ts')).ticketPdf(
    ctx,
    pass,
    'holder',
    linkWriter(pass),
    {
      face,
      turn: turn === '180' ? 180 : 0,
    },
  );
  return new Response(pdf, { headers: PDF_HEADERS });
});

/** A `print-*` file of the pass's template, under the same link as the page; never a public image. */
holderPrintRoutes.get('/:token/print/art/:name', async (c) => {
  const ctx = svc(c);
  const pass = await passForToken(ctx, c.req.param('token') ?? '');
  await assertHolderMayPrint(ctx, pass);
  const asset = await openPrintArt(ctx, pass, c.req.param('name') ?? '');
  return new Response(asset.body, { headers: { ...PRINT_ART_HEADERS, etag: asset.etag } });
});
