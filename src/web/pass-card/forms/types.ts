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
  /** The brand colour on the email's card and the page's mark. */
  color: string;
  logoUrl?: string | undefined;
}

export interface FormsRow {
  label: string;
  value: string;
}

/** Everything one template's forms draw, from preview data. Card and Paper need their own print designs. */
export interface FormsData {
  org: FormsOrg;
  /** The template's name: "Day pass". */
  template: string;
  holder: string;
  /** The facts on the email's card. */
  rows: FormsRow[];
  /** Drives the Wallet and Pass page forms. */
  view: PassView;
  card?: TicketProps | undefined;
  paper?: TicketProps | undefined;
  /** Shown on the email and the page for a test pass. */
  testNotice?: string | undefined;
  /** The org's address line on the page and in the inbox. */
  sender?: string | undefined;
}

export interface FormProps {
  data: FormsData;
  /** 1 is natural size: a phone 390 px wide, Card and Paper at their real size. */
  scale?: number | undefined;
}
