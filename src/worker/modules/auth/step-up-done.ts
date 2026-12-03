import type { Context } from 'hono';
import { STEP_UP_DONE_COPY, STEP_UP_DONE_INVALID_COPY } from '../../../shared/copy/step-up.ts';
import {
  STEP_UP_CHANNEL,
  type StepUpMessage,
  type StepUpOutcome,
} from '../../../shared/step-up-window.ts';
import type { AppBindings } from '../../platform/context.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestTheme } from '../../ssr/head.ts';
import { hostedPage } from '../../ssr/hosted.ts';
import { escapeHtml } from '../../ssr/theme.ts';
import { messagePage } from './pages.ts';
import { stepUpAttemptOf } from './step-up-attempt.ts';

/**
 * Tells the page that opened this window how the step-up ended, once, on the same-origin channel. It
 * carries the attempt id and an outcome only (the opener re-checks the session). The attempt matches
 * `STEP_UP_ATTEMPT_RE` and the rest is constant, so the JSON cannot break out of the script. The
 * window closes itself after a confirm; where it cannot, the page's own line and link stay.
 */
export function stepUpReportScript(
  nonce: string,
  attempt: string,
  outcome: StepUpOutcome,
  close = false,
): string {
  const message: StepUpMessage = { type: 'step-up', a: attempt, outcome };
  const body = `(()=>{try{window.opener=null;const c=new BroadcastChannel(${JSON.stringify(STEP_UP_CHANNEL)});c.postMessage(${JSON.stringify(message)});c.close()}catch{}${close ? 'setTimeout(()=>window.close(),100);' : ''}})();`;
  return `<script nonce="${nonce}">${body}</script>`;
}

const back = (label: string) => ({ label, href: '/', primary: true });

/** GET /auth/step-up/done?a=<attempt>: the sign-in window's last page. */
export function stepUpDone(c: Context<AppBindings>) {
  const ctx = serviceContext(c);
  const theme = requestTheme(c);
  const url = new URL(c.req.url);
  const attempt = stepUpAttemptOf(`${url.pathname}${url.search}`);
  if (!attempt) {
    ctx.log.info('auth.step_up_done_invalid', { code: 'STEP_UP_ATTEMPT_INVALID' });
    return c.html(
      messagePage(
        c.var.nonce,
        {
          title: STEP_UP_DONE_INVALID_COPY.title,
          message: STEP_UP_DONE_INVALID_COPY.message,
          action: back(STEP_UP_DONE_INVALID_COPY.back),
          art: 'broken',
        },
        theme,
      ),
      400,
    );
  }
  ctx.log.info('auth.step_up_done', { code: 'STEP_UP_DONE' });
  return c.html(
    hostedPage({
      nonce: c.var.nonce,
      theme,
      title: STEP_UP_DONE_COPY.title,
      art: 'confirm',
      lede: escapeHtml(STEP_UP_DONE_COPY.message),
      body: `<a class="btn" href="/">${escapeHtml(STEP_UP_DONE_COPY.back)}</a>`,
      after: stepUpReportScript(c.var.nonce, attempt, 'done', true),
    }),
  );
}
