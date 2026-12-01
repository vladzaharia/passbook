/** Script-free pages of the native staff app's sign-in, on the shared hosted shell. */
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { NATIVE_SIGN_IN_COPY as COPY } from '../../../shared/copy/auth-native.ts';
import { backToSignIn } from '../../ssr/error-page.tsx';
import type { PageTheme } from '../../ssr/head.ts';
import { actionHtml, hostedPage } from '../../ssr/hosted.ts';
import { escapeHtml } from '../../ssr/theme.ts';

/**
 * Where the system browser lands after Polaris ID. The button is the same URL (an app link on a
 * device whose app is installed); this page never consumes the code. `href` is built by the
 * caller from validated parameters.
 */
export function nativeReturnPage(nonce: string, href: string, theme?: PageTheme): string {
  return hostedPage({
    nonce,
    theme,
    title: COPY.returnTitle,
    art: 'login',
    replay: false,
    body: actionHtml({ label: COPY.returnOpen, href, primary: true }),
  });
}

export type NativeRefusal = 'NATIVE_CODE_INVALID' | 'NATIVE_LINK_FIRST' | 'NATIVE_UNAVAILABLE';

const REFUSALS: Record<
  NativeRefusal,
  {
    status: ContentfulStatusCode;
    art: 'expired' | 'login' | 'broken';
    title: string;
    message: string;
  }
> = {
  NATIVE_CODE_INVALID: {
    status: 403,
    art: 'expired',
    title: COPY.invalidTitle,
    message: COPY.invalidMessage,
  },
  NATIVE_LINK_FIRST: {
    status: 403,
    art: 'login',
    title: COPY.linkFirstTitle,
    message: COPY.linkFirstMessage,
  },
  NATIVE_UNAVAILABLE: {
    status: 503,
    art: 'broken',
    title: COPY.unavailableTitle,
    message: COPY.unavailableMessage,
  },
};

export const isNativeRefusal = (code: string): code is NativeRefusal => code in REFUSALS;

/** A refused native sign-in: one line and a way back to the app's sign-in. */
export function nativeRefusalPage(
  nonce: string,
  code: NativeRefusal,
  theme?: PageTheme,
): { html: string; status: ContentfulStatusCode } {
  const { status, art, title, message } = REFUSALS[code];
  return {
    status,
    html: hostedPage({
      nonce,
      theme,
      title,
      art,
      lede: escapeHtml(message),
      body: actionHtml(backToSignIn()),
    }),
  };
}
