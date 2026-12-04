import type { PassJson } from '../../../passkit/types.ts';
import type { PassView } from '../../../shared/pass-view/index.ts';
import type { TicketProps } from '../../paper/ticket.tsx';

export const FORM_KINDS = ['wallet', 'email', 'page', 'card', 'paper'] as const;
export type FormKind = (typeof FORM_KINDS)[number];

/** Phones at 80 %, Card at actual size, Paper at 30 % with a loupe for the code. */
export const DEFAULT_SCALE: Readonly<Record<FormKind, number>> = {
  wallet: 0.8,
  email: 0.8,
  page: 0.8,
  card: 1,
  paper: 0.3,
};

export interface FormsOrg {
  name: string;
  /** The brand colour. */
  color: string;
}

/**
 * Everything one template's forms draw, from its preview data. One pass drives all five forms:
 * `view` is `normalize(passJson)`, and Card and Paper come from the same pass through the print engine.
 */
export interface FormsData {
  org: FormsOrg;
  /** The template's name: "Day pass". */
  template: string;
  holder: string;
  passJson: PassJson;
  view: PassView;
  /** The clock and zone for dates on the email and the page. */
  now: Date;
  timeZone: string;
  card?: TicketProps | undefined;
  paper?: TicketProps | undefined;
}

export interface FormProps {
  data: FormsData;
  /** 1 is natural size: a phone 390 px wide, Card and Paper at their real size. */
  scale?: number | undefined;
  theme?: 'light' | 'dark' | undefined;
}
