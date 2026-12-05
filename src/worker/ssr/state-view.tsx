/**
 * The SSR pages' state screens: the app's own StateView (web/ui/state-view.tsx, hosted size)
 * rendered to static markup, so a dead link, a refusal and an error look as the app's do. Slots are
 * escaped by React; the action arrives as the page's own escaped HTML and is swapped in after.
 * The buddy's hooks (art/replay.ts, lib/motion.ts) never run on the server; dom-shim.d.ts only
 * lets the Worker project typecheck them. The scene's motion is CSS: it plays once on load, and public/buddy-replay.js replays it on a click.
 */
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OrgBrand } from '../../shared/contracts/brand.ts';
import { ENDED_STATE } from '../../shared/state-presets.ts';
import { ART_CSS, STATE_SCENE_CSS } from '../../web/ui/art/css.ts';
import { StateArt, type StateArtName } from '../../web/ui/art/state-art.tsx';
import { UnpluggedArt } from '../../web/ui/art/unplugged.tsx';
import { HOURGLASS } from '../../web/ui/art/wallet-states.tsx';
import stateViewCss from '../../web/ui/state-view.css?raw';
import { StateView } from '../../web/ui/state-view.tsx';
import { appPageHead, documentStart, type PageTheme } from './head.ts';
import { orgLogoHtml, orgMarkHtml } from './org-bar.tsx';
import { brandCss, ORG_SHELL_CSS } from './org-brand-css.ts';
import { escapeHtml, THEME_CSS, WORDMARK_CSS, wordmarkHtml } from './theme.ts';

/** Click to replay the buddy's scene; same-origin, so `script-src 'self'` covers it. */
export const REPLAY_SCRIPT = '<script src="/buddy-replay.js" defer></script>';

export const STATE_VIEW_CSS = `${ART_CSS}\n${STATE_SCENE_CSS}\n${stateViewCss}`;

/** The hosted band's art (sign-in and print pages), as static markup; `failed` makes it sad. */
export type HostedArt = StateArtName;
export function stateArtHtml(art: HostedArt, failed = false): string {
  return renderToStaticMarkup(<StateArt name={art} size="xl" failed={failed} playOnLoad />);
}

/** What the page says; each is one StateView (ui/state-view.tsx) with the art that goes with it. */
export type PageState = 'not-found' | 'ended' | 'no-access' | 'failed' | 'throttled';

export interface StatePageInput {
  state: PageState;
  title: string;
  line?: string;
  /** The one action, already escaped HTML. */
  action?: string;
  nonce: string;
  theme?: PageTheme | undefined;
  brand?: OrgBrand | undefined;
  /** Extra markup for the head (a meta tag). */
  head?: string;
  /** Markup after the page (a script). */
  after?: string;
  /** False leaves out the replay script. */
  replay?: boolean;
}

const OPEN = String.fromCharCode(0xe000);
const CLOSE = String.fromCharCode(0xe001);
const SLOT = `${OPEN}action${CLOSE}`;

/** Each page state's StateView props: the art and scene that go with it. */
export function stateProps(state: PageState): Partial<ComponentProps<typeof StateView>> {
  if (state === 'no-access') return { state: 'no-access', art: 'lock' };
  if (state === 'failed') {
    return { state: 'failed', picture: <UnpluggedArt size="sm" />, scene: 'plug', alert: true };
  }
  if (state === 'throttled') {
    return {
      state: 'failed',
      art: 'wallet',
      artState: 'login',
      aside: HOURGLASS,
      scene: 'beat',
      alert: true,
    };
  }
  if (state === 'not-found') return { state: 'not-found', art: 'wallet', artState: 'lost' };
  return ENDED_STATE;
}

/**
 * The StateView's static markup, `action` swapped in. The action's slot is the last sentinel: the
 * title and line come before it in the markup, so a sentinel in an org name cannot take its place.
 */
export function stateViewHtml(input: Pick<StatePageInput, 'state' | 'title' | 'line' | 'action'>) {
  const html = renderToStaticMarkup(
    <StateView
      size="hosted"
      heading
      title={input.title}
      line={input.line}
      action={input.action ? SLOT : undefined}
      {...stateProps(input.state)}
    />,
  );
  const at = html.lastIndexOf(SLOT);
  if (at < 0) return html;
  return html.slice(0, at) + (input.action ?? '') + html.slice(at + SLOT.length);
}

const PAGE_CSS = `.sv-bar{display:flex;align-items:center;min-height:3.5rem}
.sv-main{max-width:28rem;margin:0 auto;padding-block:1.5rem}
.sv-main .wl-state :is(h1,p){margin:0}
.sv-main .wl-state>div:last-of-type>.btn,.sv-main .wl-state .btn{width:auto}
@media(max-width:39.99rem){.sv-main .wl-state .btn{width:100%}}`;

/** A full page for one state: the brand's bar, then the StateView. */
export function renderStatePage(input: StatePageInput): string {
  const { brand } = input;
  const sheet = brand ? `${ORG_SHELL_CSS}\n${brandCss(brand)}` : ORG_SHELL_CSS;
  const suffix = brand ? brand.name : 'PassBook';
  const bar = brand ? orgLogoHtml(brand) : wordmarkHtml();
  return `${documentStart(input.theme, brand)}${appPageHead(input.title, brand ? { brand } : {})}${input.head ?? ''}<title>${escapeHtml(input.title)} · ${escapeHtml(suffix)}</title><style nonce="${input.nonce}">${THEME_CSS}\n${WORDMARK_CSS}\n${STATE_VIEW_CSS}\n${PAGE_CSS}${sheet}</style></head><body><header class="sv-bar">${bar}</header><main class="sv-main">${stateViewHtml(input)}</main>${orgMarkHtml(brand)}${input.replay === false ? '' : REPLAY_SCRIPT}${input.after ?? ''}</body></html>`;
}
