import { Ban, Download, Printer, RotateCcw, TriangleAlert } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import holderCss from '../../generated/ssr-holder.css?raw';
import type { Scene } from '../../passkit/print/scene.ts';
import { stockOf } from '../../passkit/template/paper-sizes.ts';
import type { OrgBrand } from '../../shared/contracts/brand.ts';
import { PRINT_COPY } from '../../shared/copy/print.ts';
import { drawPaperCode } from '../../shared/paper-drawing.ts';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import { pageRule } from '../../web/paper/css.ts';
import { PRINT_FONT_CSS } from '../../web/paper/scene-fonts.ts';
import { PaperTicket } from '../../web/paper/ticket.tsx';
import { BuddyArt } from '../../web/ui/art/buddy-art.tsx';
import { ART_CSS, STATE_SCENE_CSS } from '../../web/ui/art/css.ts';
import inspectCss from '../../web/ui/art/scenes/inspect.css?raw';
import type { PrintAudience, PrintPageModel } from '../modules/prints/page.ts';
import { hasUndrawable } from '../modules/prints/pdf-coverage.ts';
import type { SceneDrawing } from '../modules/prints/pdf-scene-code.ts';
import { documentStart, type PageTheme } from './head.ts';
import { actionHtml, hostedPage } from './hosted.ts';
import { iconHtml } from './icon.ts';
import { OrgBar, OrgMark } from './org-bar.tsx';
import { brandCss, ORG_SHELL_CSS } from './org-brand-css.ts';
import { PAGE_CSS, PRINT_ONLY_CSS, SCRIPT } from './print-page-assets.ts';
import { SceneSheet, sceneImages } from './scene-sheet.tsx';
import { renderStatePage } from './state-view.tsx';
import { TestRibbon } from './test-ribbon.tsx';
import { escapeHtml, THEME_CSS } from './theme.ts';

/** The code is in the page, so it is private and never cached or sent on in a referrer. */
export const PRINT_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
};

/** The org's page: its bar, then the ticket. No PassBook band; the footer line on the sheet is the only mention. */
const HOLDER_CSS = `${THEME_CSS}${holderCss}
${ART_CSS}
${STATE_SCENE_CSS}
${inspectCss}
${PAGE_CSS}
body{padding:0}
.pp-main{width:100%;max-width:64rem;margin:0 auto;padding:1.5rem max(var(--wl-gutter,1rem),env(safe-area-inset-left)) max(2rem,env(safe-area-inset-bottom))}
.pp-head h1{margin:0;font-size:var(--pk-font-size-2xl);line-height:var(--pk-line-height-2xl);font-weight:var(--pk-font-weight-semibold);letter-spacing:var(--pk-tracking-tight);color:var(--pk-text-strong)}
.pp-main .pp-stage{margin-top:1rem}
.pp-main .pp-stage,.pp-main .pp-head,.pp-main .pp-back{max-width:40rem}
.pp-lede{margin:.25rem 0 0;font-size:.875rem;line-height:1.25rem;color:var(--pk-text-muted)}
.pp-scene{position:relative;width:128px;height:96px;margin:0 0 1rem;pointer-events:none}
.pp-scene .wl-art{width:128px;height:96px}
.pp-scene>[data-replay]{display:block}
.pp-back{display:flex;margin-top:.5rem}`;

const button = (
  act: string,
  label: string,
  icon: Parameters<typeof iconHtml>[0],
  primary = false,
  extra = '',
) =>
  `<button class="btn${primary ? '' : ' outline'}" type="button" data-act="${act}"${extra}>${iconHtml(icon)}${escapeHtml(label)}</button>`;

const confirm = (which: 'reprint' | 'void', text: string, path: string) =>
  `<div class="pp-confirm" data-confirm="${which}" role="group" aria-label="${escapeHtml(text)}" hidden><p>${escapeHtml(text)}</p><button class="btn" type="button" data-act="yes" data-path="${path}">${escapeHtml(PRINT_COPY.confirmYes)}</button><button class="btn outline" type="button" data-act="cancel">${escapeHtml(PRINT_COPY.cancel)}</button></div>`;

export interface PrintPageProps {
  model: PrintPageModel;
  audience: PrintAudience;
  /** The holder's way back to the pass page. */
  backHref?: string;
  /** The PDF of the active print. */
  pdfHref?: string;
  /** The print laid out by the engine (`pageScene`); without it the page draws the existing ticket. */
  scene?: Scene<SceneDrawing>;
  /** Where the template's images are served (ends in `/`): `/p/{token}/assets/` for a holder. */
  assetBase?: string;
  /** Where the template's print art is served (ends in `/`): its own route, under the page's capability. */
  artBase?: string;
  /** Appended to staff URLs that a browser opens, so a Test pass is read in Test mode: `?mode=test`. */
  modeQuery?: string;
  nonce: string;
  theme?: PageTheme;
  /** The org's brand kit (`orgBrandOf`): its logo leads the bar, its accent colours the page, its mark sets the foot. */
  brand?: OrgBrand;
}

/** The scene's fonts ride in the page's nonced style: the pen's own `<style>` would meet the CSP unnonced. */
const fontsOf = (props: PrintPageProps) => (props.scene ? `\n${PRINT_FONT_CSS}` : '');

const HEAD =
  '<meta name="robots" content="noindex, nofollow, noarchive"><meta name="referrer" content="no-referrer">';

type Ready = Extract<PrintPageModel, { state: 'ready' }>;

/** The sheet, drawn with the print's own number and time and the template's images. */
function sheetHtml(props: PrintPageProps, model: Ready) {
  const { assetBase, artBase } = props;
  const under = (base: string | undefined) => (name: string | undefined) =>
    base && name ? `${base}${encodeURIComponent(name)}${props.modeQuery ?? ''}` : undefined;
  const url = under(assetBase);
  if (props.scene) {
    return renderToStaticMarkup(
      <SceneSheet
        scene={props.scene}
        images={sceneImages(
          {
            logo: model.files.logo,
            art: model.files.art,
            print: model.files.print,
            photo: model.photo,
          },
          url,
          under(artBase),
        )}
        label={PRINT_COPY.title}
        quad={model.quad ?? ''}
      />,
    );
  }
  return renderToStaticMarkup(
    <PaperTicket
      content={model.content}
      design={model.design}
      quad={model.quad ?? ''}
      drawing={drawPaperCode(toSvg, model.design.barcode, model.code)}
      mode={model.mode}
      mark={model.mark}
      issued={{ generation: model.generation, at: new Date(model.printedAt).toISOString() }}
      assets={{ logo: url(model.files.logo), art: url(model.files.art), photo: model.photo }}
    />,
  );
}

/** Card stock goes to a card printer, not the page: it opens the PDF of each face. */
function faceLinks(props: PrintPageProps, model: Ready): string[] {
  const { pdfHref, scene } = props;
  if (!pdfHref || stockOf(model.design.size) !== 'card' || model.design.sheet) return [];
  const faces = [
    ['front', PRINT_COPY.front],
    ...(!scene || scene.pages.some((p) => p.face === 'back')
      ? [['back', PRINT_COPY.backFace]]
      : []),
  ] as const;
  const join = pdfHref.includes('?') ? '&' : '?';
  return faces.map(
    ([face, label], i) =>
      `<a class="btn${i ? ' outline' : ''}" href="${escapeHtml(`${pdfHref}${join}face=${face}`)}" target="_blank" rel="noopener" data-face="${face}">${iconHtml(Printer)}${escapeHtml(label)}</a>`,
  );
}

/** Print first, then the PDF; a holder can also reprint or void. All before the sheet in reading order. */
function actionsHtml(props: PrintPageProps) {
  const holder = props.audience === 'holder';
  const mayChange = holder && props.model.state === 'ready' && props.model.holderMayChange;
  const cards = props.model.state === 'ready' ? faceLinks(props, props.model) : [];
  const actions = [
    ...(cards.length > 0
      ? cards
      : [
          button(
            'print',
            PRINT_COPY.print,
            Printer,
            true,
            ` data-drawn="${holder ? 'holder' : 'staff'}"`,
          ),
        ]),
    ...(props.pdfHref && cards.length === 0
      ? [
          `<a class="btn outline" href="${escapeHtml(props.pdfHref)}" download>${iconHtml(Download)}${escapeHtml(PRINT_COPY.download)}</a>`,
        ]
      : []),
    ...(mayChange
      ? [button('reprint', PRINT_COPY.reprint, RotateCcw), button('void', PRINT_COPY.void, Ban)]
      : []),
  ].join('');
  const lossy =
    props.model.state === 'ready' && hasUndrawable(props.model.content)
      ? `<p class="callout pp-lossy" data-lossy>${iconHtml(TriangleAlert)}<span>${escapeHtml(PRINT_COPY.lossy)}</span></p>`
      : '';
  const stale =
    props.model.state === 'ready' && props.model.stale
      ? `<p class="callout pp-lossy" data-stale>${iconHtml(TriangleAlert)}<span>${escapeHtml(holder ? PRINT_COPY.staleHolder : PRINT_COPY.stale)}</span></p>`
      : '';
  return `${stale}${lossy}<div class="pp-actions">${actions}</div>${
    mayChange
      ? `${confirm('reprint', PRINT_COPY.confirmReprint, '/reprint')}${confirm('void', PRINT_COPY.confirmVoid, '/void')}`
      : ''
  }<p class="pp-error callout" role="alert" data-error hidden></p>`;
}

/** The body under the title: the two states and the ready sheet, for both audiences. */
function stateBody(props: PrintPageProps): { body: string; sheet: boolean } {
  const { model } = props;
  const holder = props.audience === 'holder';
  const back = props.backHref
    ? `<div class="pp-back">${actionHtml({ label: PRINT_COPY.back, href: props.backHref })}</div>`
    : '';
  if (model.state === 'unavailable') return { sheet: false, body: back };
  if (model.state === 'empty')
    return {
      sheet: false,
      body: `<div class="pp-empty pp-stage"><p>${escapeHtml(model.again ? PRINT_COPY.againNote : holder ? PRINT_COPY.noPrint : PRINT_COPY.noPrintStaff)}</p>${
        holder
          ? `<div class="pp-actions">${button('make', model.again ? PRINT_COPY.again : PRINT_COPY.make, Printer, true)}</div>`
          : ''
      }<p class="pp-error callout" role="alert" data-error hidden></p></div>${back}`,
    };
  return {
    sheet: true,
    body: `<div class="pp-stage">${actionsHtml(props)}${sheetHtml(props, model)}</div>${back}`,
  };
}

/** The holder's page: the org's bar, the title, the lede and actions, then the sheet. */
function holderPage(props: PrintPageProps): string {
  const { model } = props;
  const { body, sheet } = stateBody(props);
  const heading = PRINT_COPY.title;
  // The buddy shows only in the empty state, looking over an empty page.
  const art =
    model.state === 'empty'
      ? renderToStaticMarkup(<BuddyArt mood="curious" scene="inspect" size="xl" playOnLoad />)
      : '';
  const bar = renderToStaticMarkup(
    <div className="pp-noprint">
      <OrgBar orgName={model.orgName} brand={props.brand} />
      <div className="pp-ribbon">
        <TestRibbon mode={model.mode} what="pass" />
      </div>
    </div>,
  );
  const page = model.state === 'ready' ? pageRule(model.design.size, model.design.sheet) : '';
  const mark = renderToStaticMarkup(
    <div className="pp-noprint">
      <OrgMark brand={props.brand} />
    </div>,
  );
  const lede = sheet ? `<p class="pp-lede">${escapeHtml(PRINT_COPY.lede)}</p>` : '';
  const scene = art ? `<div class="scene pp-scene" aria-hidden="true">${art}</div>` : '';
  return `${documentStart(props.theme, props.brand)}${HEAD}<title>${escapeHtml(heading)}</title><style nonce="${props.nonce}">${HOLDER_CSS}\n${ORG_SHELL_CSS}\n${page}\n${PRINT_ONLY_CSS}${fontsOf(props)}${brandCss(props.brand)}</style></head><body><div class="[--wl-gutter:1rem] sm:[--wl-gutter:1.5rem]">${bar}<main class="pp-main">${scene}<div class="pp-head"><h1>${escapeHtml(heading)}</h1>${lede}</div>${body}</main>${mark}</div>${SCRIPT(props.nonce)}</body></html>`;
}

/** A print that cannot be shown: the shared no-access state, for both audiences. */
function unavailablePage(props: PrintPageProps, orgName: string): string {
  return renderStatePage({
    nonce: props.nonce,
    theme: props.theme,
    brand: props.brand,
    state: 'no-access',
    title: PRINT_COPY.unavailable,
    line: PRINT_COPY.unavailableLine(orgName),
    ...(props.backHref
      ? { action: actionHtml({ label: PRINT_COPY.back, href: props.backHref }) }
      : {}),
    head: HEAD,
    replay: false,
  });
}

/**
 * The print page. A holder gets the org's bar and the ticket; staff keep the hosted PassBook shell.
 * The code appears only in the sheet's barcode geometry and its typed line.
 */
export function renderPrintPage(props: PrintPageProps): string {
  const { model } = props;
  if (model.state === 'unavailable') return unavailablePage(props, model.orgName);
  if (props.audience === 'holder') return holderPage(props);
  const strip = renderToStaticMarkup(<TestRibbon mode={model.mode} what="pass" />);
  const ribbon = strip ? `<div class="pp-ribbon">${strip}</div>` : '';
  const { body, sheet } = stateBody(props);
  const page = model.state === 'ready' ? pageRule(model.design.size, model.design.sheet) : '';
  return hostedPage({
    nonce: props.nonce,
    ...(props.theme ? { theme: props.theme } : {}),
    ...(props.brand ? { brand: props.brand } : {}),
    title: PRINT_COPY.staffTitle,
    art: 'login',
    ...(sheet ? { lede: escapeHtml(PRINT_COPY.lede) } : {}),
    wide: true,
    css: `${PAGE_CSS}\n${page}\n${PRINT_ONLY_CSS}${fontsOf(props)}`,
    head: HEAD,
    body: `${ribbon}${body}`,
    after: SCRIPT(props.nonce),
  });
}
