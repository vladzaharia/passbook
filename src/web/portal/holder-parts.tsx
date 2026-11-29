import { Ban, Clock, EyeOff, Mail } from 'lucide-react';
import { HOLDER_COPY } from '../../shared/copy/holder.ts';
import { Callout } from '../ui/callout.tsx';

/** The org's support contacts, already checked (public/service.ts supportContacts). */
export interface HolderSupport {
  email: string | null;
  url: string | null;
  /** PassBook's own support, because the org has none. */
  platform?: true | undefined;
}

const LINK = 'font-medium text-accent-fg underline-offset-4 hover:underline';

/** Pass page: mail the pass to its holder again, a row of the other ways. A plain form, so it
 * works without script. */
export function SendAgain({
  action,
  again,
}: {
  action: string;
  again: 'sent' | 'wait' | null | undefined;
}) {
  return (
    <>
      <form method="post" action={action}>
        <button type="submit" className="wl-other">
          <Mail aria-hidden />
          <span>{HOLDER_COPY.emailPassAgain}</span>
        </button>
      </form>
      {again ? (
        <p role="status" className="wl-other-status">
          {again === 'sent' ? HOLDER_COPY.sendAgainSent : HOLDER_COPY.sendAgainWait}
        </p>
      ) : null}
    </>
  );
}

/** The org's support contacts while the pass is live (the voided note carries its own). */
export function Help({ support }: { support: HolderSupport }) {
  return (
    <p className="text-sm text-fg-muted [overflow-wrap:anywhere]">
      {HOLDER_COPY.help}:{' '}
      {support.email ? (
        <a href={`mailto:${support.email}`} className={LINK}>
          {support.email}
        </a>
      ) : null}
      {support.email && support.url ? ' · ' : null}
      {support.url ? (
        <a href={support.url} className={LINK}>
          {support.url}
        </a>
      ) : null}
    </p>
  );
}
