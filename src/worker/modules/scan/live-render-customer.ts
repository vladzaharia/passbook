import {
  type CustomerViewOptions,
  renderCustomerView,
} from '../../../passkit/template/scan-display/customer.ts';
import {
  type ScanCustomerView,
  ScanCustomerViewSchema,
} from '../../../shared/contracts/scan-customer.ts';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import type { LiveRecipient } from './live-auth.ts';
import { bandWord, type CustomerAudience, forLevel, isHold, levelTwoOf } from './live-level2.ts';
import { type LiveRingRow, redactedRow } from './live-ring.ts';

/** What a body says under the band: an ok receipt or a review draft always names its headline. */
export interface CustomerSay {
  headline: string;
  sub: string | null;
  /** A review's figure, set apart from its label. */
  figure?: string;
}

/**
 * The view a customer screen draws. A system view: the band, then the first name on ok, review and
 * ready when the pass is still visible and the session greets. The doc-named chips and panel ride
 * only a visible pass. No reason, staff, photo, pass id, count or other holder.
 */
function customerView(
  recipient: CustomerAudience,
  entry: LiveRingRow,
  visible: boolean,
  screen: { screen: 'ok' | 'review'; say: CustomerSay } | { screen: 'ready' | 'see_desk' | 'hold' },
): ScanCustomerView {
  const { row } = entry;
  const settings = recipient.customer;
  const refusal = screen.screen === 'see_desk' || screen.screen === 'hold';
  const named = visible && !refusal && row.holder ? row.holder : null;
  const common = {
    ref: row.id,
    at: row.at,
    where: '',
    test: recipient.actor.mode === 'test',
    locale: 'en',
    timeZone: recipient.actor.timeZone,
    now: row.at,
    ...(settings.greet === undefined ? {} : { greet: settings.greet }),
    refusedLine: bandWord(recipient, entry, visible, 'desk'),
  };
  const options: CustomerViewOptions =
    'say' in screen
      ? {
          ...common,
          screen: screen.screen,
          headline: screen.say.headline,
          sub: screen.say.sub,
          ...(screen.say.figure ? { figure: screen.say.figure } : {}),
        }
      : { ...common, screen: screen.screen === 'hold' ? 'see_desk' : screen.screen };
  const drawn = renderCustomerView(
    named ? { v: 1, header: {}, holder: '{{pass.title}}' } : null,
    named ? { pass: { title: named, templateName: '' } } : {},
    options,
  );
  // A hold is the refusal's body with its own word: the desk decides, nothing else shows.
  const view: ScanCustomerView =
    screen.screen === 'hold'
      ? {
          ...drawn,
          screen: 'hold',
          band: { headline: bandWord(recipient, entry, visible, 'hold'), sub: null },
        }
      : drawn;
  const extras = visible && entry.customer && !refusal ? entry.customer : null;
  const checked = ScanCustomerViewSchema.safeParse({
    ...view,
    ...extras,
    ...levelTwoOf(recipient, entry, visible, screen.screen),
    ...(settings.welcome ? { welcome: settings.welcome } : {}),
  });
  return forLevel(recipient, checked.success ? checked.data : view);
}

/** The receipt as this screen may show it: the headline always, the balance line only while the session shows amounts. */
function receiptSay(
  recipient: CustomerAudience,
  receipt: LiveRingRow['receipt'],
): CustomerSay | null {
  if (!receipt) return null;
  const hide = receipt.balance && recipient.customer.showDraft === false;
  return { headline: receipt.headline, sub: hide ? null : receipt.sub };
}

/** The body a customer screen draws for a ring row; null when the session hides it. */
export function customerRow(
  recipient: CustomerAudience,
  entry: LiveRingRow,
  visible: boolean,
): ScanLiveRow | null {
  const { row } = entry;
  const base = redactedRow(row, true);
  if (row.kind === 'undo') return base;
  if (row.kind === 'ready' && recipient.customer.showReady === false) return null;
  const view =
    row.kind === 'ok'
      ? customerView(recipient, entry, visible, {
          screen: 'ok',
          // The receipt names the value, so it rides a visible pass like the doc-named panel.
          say: receiptSay(recipient, visible ? entry.receipt : null) ?? {
            headline: bandWord(recipient, entry, visible, row.direction === 'out' ? 'out' : 'in'),
            sub: null,
          },
        })
      : customerView(recipient, entry, visible, {
          screen: row.kind === 'ready' ? 'ready' : isHold(recipient, row) ? 'hold' : 'see_desk',
        });
  return { ...base, ...(row.replaces ? { replaces: row.replaces } : {}), customer: view };
}

/** The review body for a draft over a ready entry (the pass is known to be current). */
export const draftView = (recipient: LiveRecipient, entry: LiveRingRow, say: CustomerSay) =>
  customerView(recipient, entry, true, { screen: 'review', say });
