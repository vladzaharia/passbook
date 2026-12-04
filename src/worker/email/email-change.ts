import {
  EMAIL_CHANGE_SUBJECT,
  type EmailChange,
  emailChangeBody,
} from '../../shared/copy/account.ts';
import { notice } from './org-closed.ts';

/** To every other verified address of an account whose email list or primary just changed. */
export const emailChangeEmail = (base: string, change: EmailChange, address: string) =>
  notice(base, EMAIL_CHANGE_SUBJECT, emailChangeBody(change, address));
