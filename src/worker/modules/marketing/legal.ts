import type { Context } from 'hono';
import { LEGAL, legalVersion } from '../../../shared/legal/index.ts';
import { parseAudience, renderLegalMain, versionPath } from '../../../shared/legal/render.ts';
import type { LegalDoc } from '../../../shared/legal/types.ts';
import type { AppBindings } from '../../platform/context.ts';
import { notFoundHandler } from '../../platform/error-handler.ts';
import { asBrowserPage } from '../../ssr/error-response.ts';
import { builtPage, notBuilt, pageResponse } from './pages.ts';

type Ctx = Context<AppBindings>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * /terms and /privacy (the current version) and /terms/<date> (any published version, permanent).
 * The built shell's <main> and head are filled here, so the text reads without script.
 */
export async function legalPage(c: Ctx, doc: LegalDoc, date?: string): Promise<Response> {
  const manifest = LEGAL[doc];
  const version =
    date === undefined
      ? legalVersion(doc, manifest.current)
      : DATE.test(date)
        ? legalVersion(doc, date)
        : undefined;
  if (!version) return await asBrowserPage(c, notFoundHandler(c));
  const page = await builtPage(c, 'legal');
  if (!page) return await notBuilt(c);

  const isCurrent = version.date === manifest.current;
  const filter = parseAudience(new URL(c.req.url).searchParams.get('for'));
  const base = c.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const url = `${base}${versionPath(manifest, version.date)}`;
  const title = `PassBook · ${manifest.name}${isCurrent ? '' : ` · ${version.effective}`}`;
  const description = version.content.lede;
  const setContent = (value: string) => ({
    element: (el: Element) => {
      el.setAttribute('content', value);
    },
  });
  const rewritten = new HTMLRewriter()
    .on('title', {
      element: (el) => {
        el.setInnerContent(title);
      },
    })
    .on('meta[name="description"]', setContent(description))
    .on('meta[property="og:description"]', setContent(description))
    .on('meta[property="og:title"]', setContent(title))
    .on('meta[property="og:url"]', setContent(url))
    .on('link[rel="canonical"]', {
      element: (el) => {
        el.setAttribute('href', url);
      },
    })
    .on('main', {
      element: (el) => {
        el.setInnerContent(renderLegalMain(manifest, version, filter), { html: true });
      },
    })
    .transform(new Response(page.html));
  return pageResponse(
    c,
    { html: rewritten.body ?? '', etag: null },
    {
      'cache-control': date
        ? 'public, max-age=31536000, immutable, no-transform'
        : 'public, max-age=300, no-transform',
      // An earlier version stays readable at its address but is not what a search result should lead to.
      'x-robots-tag': isCurrent ? 'index, follow' : 'noindex, follow',
    },
  );
}
