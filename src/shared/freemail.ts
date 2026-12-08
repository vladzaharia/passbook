import { isUnverifiedEmail } from './email.ts';

/** A shared mailbox provider says nothing about one customer. */
const FREEMAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'fastmail.com',
]);

/** A domain worth comparing: not a shared mailbox provider and not the unverified placeholder. */
export const usableDomain = (domain: string): boolean =>
  !FREEMAIL.has(domain) && !isUnverifiedEmail(`x@${domain}`);
