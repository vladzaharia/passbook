import { UNSUBSCRIBE_COPY } from '../../shared/copy/unsubscribe.ts';
import type { PageTheme } from './head.ts';
import { hostedPage, postButton } from './hosted.ts';
import { escapeHtml } from './theme.ts';

export type UnsubscribePage =
  | { kind: 'ask'; orgName: string; action: string }
  | { kind: 'done' }
  | { kind: 'invalid' };

export const unsubscribeStatus = (page: UnsubscribePage): 200 | 404 =>
  page.kind === 'invalid' ? 404 : 200;

export function renderUnsubscribePage(
  page: UnsubscribePage,
  nonce: string,
  theme?: PageTheme,
): string {
  const base = { nonce, ...(theme ? { theme } : {}) };
  if (page.kind === 'ask')
    return hostedPage({
      ...base,
      title: UNSUBSCRIBE_COPY.ask(page.orgName),
      art: 'confirm',
      body: postButton(page.action, escapeHtml(UNSUBSCRIBE_COPY.confirm)),
    });
  if (page.kind === 'done')
    return hostedPage({
      ...base,
      title: UNSUBSCRIBE_COPY.done,
      lede: escapeHtml(UNSUBSCRIBE_COPY.doneLine),
      art: 'confirm',
      body: '',
    });
  return hostedPage({
    ...base,
    title: UNSUBSCRIBE_COPY.invalid,
    lede: escapeHtml(UNSUBSCRIBE_COPY.invalidLine),
    art: 'broken',
    body: '',
  });
}
