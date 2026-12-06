/**
 * HTML error pages for worker routes a browser opens (never problem+json there): the SPA's error
 * card with the slug's still behind it (error-card-page.tsx). The words are the card's
 * (shared/copy/error-card.ts), so the page and the app say the same thing.
 */
import { ArrowLeft, WalletCards } from 'lucide-react';
import type { OrgBrand } from '../../shared/contracts/brand.ts';
import { AUTH_PAGE_COPY } from '../../shared/copy/sign-in.ts';
import { STATE_COPY, waitLine } from '../../shared/copy/states.ts';
import { PASS_SAVE_PATH } from '../../shared/pass-offline.ts';
import { renderErrorCardPage } from './error-card-page.tsx';
import type { PageTheme } from './head.ts';
import type { PageAction } from './hosted.ts';

export interface ErrorPageInput {
  status: number;
  nonce: string;
  /** The visitor's theme choice (requestTheme). */
  theme?: PageTheme;
  /** Overrides the status default. */
  title?: string;
  line?: string;
  /** Replaces the card's actions with this one link (`href` "" reloads the page). */
  action?: PageAction;
  /** The platform context's request id: the card shows its support code and the id. */
  requestId?: string | undefined;
  /** Epoch ms from the request's clock, for the card's Time row. */
  now?: number | undefined;
  /** Seconds from a 429's Retry-After header. */
  retryAfter?: number | null;
  /** The org the failed page belonged to, when the caller knows it: its shell leads. */
  brand?: OrgBrand;
}

/** Not found and forbidden lead home, as the app's pages do. */
export const GO_TO_MY_PASSES: PageAction = {
  label: STATE_COPY.goToMyPasses,
  href: '/',
  icon: WalletCards,
};

export const backToSignIn = (href = '/login'): PageAction => ({
  label: AUTH_PAGE_COPY.backToSignIn,
  href,
  icon: ArrowLeft,
});

// The card's 502 and 504 words say the page retries by itself; this page runs no script.
const NO_SCRIPT_LINE: Record<number, string> = {
  502: 'Try again in a minute.',
  504: 'Try again in a minute.',
};

export function renderErrorPage(input: ErrorPageInput): string {
  // Switch account is a plain form: save.js clears this phone's saved passes before it posts.
  const forbidden = input.status === 403 && !input.action;
  const sentence =
    input.line ??
    (input.status === 429 ? waitLine(input.retryAfter) : NO_SCRIPT_LINE[input.status]);
  return renderErrorCardPage({
    status: input.status,
    nonce: input.nonce,
    theme: input.theme,
    brand: input.brand,
    requestId: input.requestId,
    now: input.now,
    title: input.title,
    sentence,
    ...(input.action ? { action: { label: input.action.label, href: input.action.href } } : {}),
    ...(forbidden ? { after: `<script src="${PASS_SAVE_PATH}" defer></script>` } : {}),
  });
}
