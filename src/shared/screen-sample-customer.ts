import type { ScanCustomerView } from './contracts/scan-customer.ts';
import type { CUSTOMER_PREVIEW_STATES } from './contracts/scan-settings-preview.ts';
import { CUSTOMER_COPY } from './copy/scan-customer.ts';
import { SCREEN_SAMPLE } from './screen-sample.ts';

export type CustomerSampleState = (typeof CUSTOMER_PREVIEW_STATES)[number];

export interface CustomerSampleOptions {
  /** Words the draft sets per verdict slot; an absent slot keeps the fixed copy. */
  words?: Partial<Record<'in' | 'out' | 'hold' | 'desk', string>>;
  welcome?: string;
  partial?: boolean;
}

const BASE = {
  v: 1,
  ref: 'sample',
  at: SCREEN_SAMPLE.at,
  where: SCREEN_SAMPLE.where,
  chips: [] as ScanCustomerView['chips'],
  panel: null,
  lines: [] as ScanCustomerView['lines'],
  milestone: null,
  test: false,
} as const;

/**
 * The guest-screen view for one preview state, built from `SCREEN_SAMPLE` only. The worker's
 * preview handler and the Console's preview pane both call it, so the pane never needs a request.
 */
export function customerSampleView(
  state: CustomerSampleState,
  opts: CustomerSampleOptions = {},
): ScanCustomerView {
  const { words = {}, welcome, partial } = opts;
  const first = SCREEN_SAMPLE.holder.firstName;
  const greet = CUSTOMER_COPY.greet.replace('{name}', first);
  const live = SCREEN_SAMPLE.liveCode === 'verified' ? { liveCode: true as const } : {};
  const until = { until: CUSTOMER_COPY.goodUntil.replace('{when}', SCREEN_SAMPLE.until) };
  const band = (headline: string, sub: string | null = null) => ({ headline, sub });
  switch (state) {
    case 'ready':
      return {
        ...BASE,
        screen: 'ready',
        greet: null,
        band: band(welcome ?? CUSTOMER_COPY.welcome),
        ...live,
      };
    case 'review':
      return {
        ...BASE,
        screen: 'review',
        greet,
        band: band(CUSTOMER_COPY.toPay),
        figure: SCREEN_SAMPLE.paid.text,
        ...live,
      };
    case 'hold':
      return {
        ...BASE,
        screen: 'hold',
        greet: null,
        band: band(words.hold ?? CUSTOMER_COPY.holdHeadline),
      };
    case 'desk':
      return {
        ...BASE,
        screen: 'see_desk',
        greet: null,
        band: band(words.desk ?? CUSTOMER_COPY.refusedLine),
      };
    case 'out':
      return {
        ...BASE,
        screen: 'ok',
        greet: CUSTOMER_COPY.bye.replace('{name}', first),
        band: band(words.out ?? CUSTOMER_COPY.checkedOut),
        direction: 'out',
        ...live,
      };
    case 'value':
      return {
        ...BASE,
        screen: 'ok',
        greet,
        band: band('Paid'),
        figure: SCREEN_SAMPLE.paid.text,
        direction: 'in',
        ...live,
        ...until,
        ...(partial ? { partial: true as const } : {}),
      };
    default:
      return {
        ...BASE,
        screen: 'ok',
        greet,
        band: band(words.in ?? CUSTOMER_COPY.checkedIn),
        direction: 'in',
        ...live,
        ...until,
        ...(partial ? { partial: true as const } : {}),
      };
  }
}
