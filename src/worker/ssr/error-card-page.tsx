/**
 * The SPA's error card (web/ui/error-card) as a full server-rendered page: same copy, same model,
 * same stylesheets, plus the slug's committed still behind it (public/error-stills). It needs no
 * script: Details for support is a native <details>, and the grabber, Copy details and retry
 * back-off stay off until script marks the card (`data-js`). Only the support code and request id
 * reach the page; an error's own text, stack and ids never do.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type { OrgBrand } from '../../shared/contracts/brand.ts';
import type { ErrorAction } from '../../shared/copy/error-card.ts';
import { buildModel, supportHref } from '../../shared/error-card-model.ts';
import cardCss from '../../web/ui/error-card/error-card.css?raw';
import faceCss from '../../web/ui/error-card/error-card-face.css?raw';
import stubCss from '../../web/ui/error-card/error-card-stub.css?raw';
import variantsCss from '../../web/ui/error-card/error-card-variants.css?raw';
import stageCss from '../../web/ui/error-stage/error-stage.css?raw';
import { sceneFor } from '../../web/ui/error-stage/scene-map.ts';
import { appPageHead, documentStart, type PageTheme } from './head.ts';
import { OrgLogo, OrgMark } from './org-bar.tsx';
import { brandCss, ORG_SHELL_CSS } from './org-brand-css.ts';
import { escapeHtml, THEME_CSS } from './theme.ts';

const FOOT_CSS = '.ec .org-foot{padding:8px 0 0}';
export const ERROR_CARD_CSS = [cardCss, faceCss, stubCss, variantsCss, stageCss, FOOT_CSS].join(
  '\n',
);

export interface ErrorCardPageInput {
  status: number;
  nonce: string;
  theme?: PageTheme | undefined;
  /** The org the page belonged to, when the caller knows it: its name leads the card. */
  brand?: OrgBrand | undefined;
  /** The platform context's request id; the support code derives from it. */
  requestId?: string | undefined;
  /** Epoch ms for the Time row (ctx.clock.now()); no Time row without it. */
  now?: number | undefined;
  /** Overrides the slug's scene and words (a dead link is `gone`). */
  slug?: string | undefined;
  title?: string | undefined;
  sentence?: string | undefined;
  /** Replaces both actions with one link. */
  action?: { label: string; href: string } | undefined;
  /** Markup after the card (a same-origin script). */
  after?: string | undefined;
}

const SIGN_OUT = '/auth/logout?next=%2Flogin';

const HREFS: Record<string, string> = {
  home: '/',
  back: '/',
  'sign-in': '/login',
  retry: '',
  reload: '',
};

function Action({
  action,
  kind,
  contact,
}: {
  action: ErrorAction | null;
  kind: 'primary' | 'secondary';
  contact: string | null;
}) {
  if (!action) return null;
  if (action.id === 'switch-account') {
    // A plain form: save.js (the page's `after`) clears this phone's saved passes before it posts.
    return (
      <form method="post" action={SIGN_OUT}>
        <button type="submit" className="ec-btn" data-kind={kind} data-action={action.id}>
          {action.label}
        </button>
      </form>
    );
  }
  const href = action.id === 'support' ? contact : HREFS[action.id];
  if (href === undefined || href === null) return null;
  return (
    <a className="ec-btn" data-kind={kind} data-action={action.id} href={href}>
      {action.label}
    </a>
  );
}

function Still({ scene, theme }: { scene: string; theme: PageTheme }) {
  const src = (t: string, size: string) => `/error-stills/${scene}-${t}-${size}.png`;
  return (
    <picture className="es-still">
      {theme ? (
        <source media="(min-width: 900px)" srcSet={src(theme, 'wide')} />
      ) : (
        <>
          <source
            media="(prefers-color-scheme: dark) and (min-width: 900px)"
            srcSet={src('dark', 'wide')}
          />
          <source media="(prefers-color-scheme: dark)" srcSet={src('dark', 'narrow')} />
          <source media="(min-width: 900px)" srcSet={src('light', 'wide')} />
        </>
      )}
      <img src={src(theme ?? 'light', 'narrow')} alt="" decoding="async" />
    </picture>
  );
}

function modelOf(input: ErrorCardPageInput) {
  const { brand } = input;
  return buildModel(
    {
      slug: input.slug,
      status: input.status,
      audience: 'holder',
      requestId: input.requestId,
      title: input.title,
      sentence: input.sentence,
      org: {
        name: brand?.name,
        supportUrl: brand?.supportUrl ?? undefined,
        supportEmail: brand?.supportEmail ?? undefined,
      },
    },
    input.now ?? 0,
  );
}

type CardModel = ReturnType<typeof modelOf>;

function CardPage({ input, m }: { input: ErrorCardPageInput; m: CardModel }) {
  const link = supportHref(m);
  return (
    <>
      <div className="ec-stage" data-error-stage={m.row.slug} aria-hidden="true">
        <Still scene={sceneFor(m.row.slug)} theme={input.theme} />
      </div>
      <main
        className="ec"
        data-size="auto"
        data-audience="holder"
        data-slug={m.row.slug}
        aria-labelledby="ec-title"
      >
        <div className="ec-card">
          <div className="ec-face">
            <div className="ec-top">
              <div className="ec-lockup">
                {input.brand?.logo ? (
                  <OrgLogo brand={input.brand} />
                ) : (
                  <b>{m.org.name || 'PassBook'}</b>
                )}
              </div>
            </div>
            <h1 className="ec-title" id="ec-title">
              {m.title}
            </h1>
            <p className="ec-sentence">{m.sentence}</p>
            <div className="ec-actions">
              {input.action ? (
                <a
                  className="ec-btn"
                  data-kind="primary"
                  data-action="link"
                  href={input.action.href}
                >
                  {input.action.label}
                </a>
              ) : (
                <>
                  <Action action={m.copy.primary} kind="primary" contact={link} />
                  <Action action={m.copy.secondary} kind="secondary" contact={link} />
                </>
              )}
            </div>
          </div>
          <div className="ec-perf" aria-hidden="true">
            <i />
          </div>
          <div className="ec-stub">
            <div className="ec-bar">
              <details className="ec-details">
                <summary>Details for support</summary>
                {m.supportCode ? (
                  <p className="ec-code">
                    <span>Support code</span> <b dir="ltr">{m.supportCode}</b>
                  </p>
                ) : null}
                {input.now !== undefined ? (
                  <dl className="ec-rows">
                    <div className="ec-row">
                      <dt>Time</dt>
                      <dd data-plain="">{m.timeText}</dd>
                    </div>
                  </dl>
                ) : null}
              </details>
            </div>
            <div className="ec-links">
              {link ? (
                <a href={link}>{m.org.name ? `Contact ${m.org.name}` : 'Contact support'}</a>
              ) : (
                <span>Ask whoever issued your pass.</span>
              )}
            </div>
            {input.brand ? <OrgMark brand={input.brand} /> : null}
          </div>
        </div>
      </main>
    </>
  );
}

/** One error response as a page. */
export function renderErrorCardPage(input: ErrorCardPageInput): string {
  const m = modelOf(input);
  const body = renderToStaticMarkup(<CardPage input={input} m={m} />);
  const { brand } = input;
  const name = brand ? brand.name : 'PassBook';
  const sheet = brand ? `${ORG_SHELL_CSS}\n${brandCss(brand)}` : ORG_SHELL_CSS;
  return `${documentStart(input.theme, brand)}${appPageHead(m.title, brand ? { brand } : {})}<title>${escapeHtml(m.title)} · ${escapeHtml(name)}</title><style nonce="${input.nonce}">${THEME_CSS}\n${ERROR_CARD_CSS}\n${sheet}</style></head><body>${body}${input.after ?? ''}</body></html>`;
}
