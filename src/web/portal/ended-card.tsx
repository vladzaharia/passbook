import { WalletCards } from 'lucide-react';
import { HOLDER_COPY } from '../../shared/copy/holder.ts';
import { ENDED_STATE } from '../../shared/state-presets.ts';
import { buttonVariants } from '../ui/button-variants.ts';
import { StateView } from '../ui/state-view.tsx';
import type { HolderSupport } from './holder-parts.tsx';

/** /p: "Email me my passes" posts here; `state` is the answer the redirect carried. */
export interface EndedSignIn {
  action: string;
  state: 'sent' | 'wait' | null;
}

const BTN = 'w-full sm:w-auto';

/**
 * A voided, expired or removed pass: the shared state, one line asking the org for a new pass, and
 * one way on: Go to My passes in the portal, Email me my passes on /p (which cannot sign in).
 */
export function EndedCard({
  state,
  title,
  orgName,
  message,
  myPassesHref,
  signin,
  support,
}: {
  state: 'voided' | 'expired' | 'removed';
  /** A bundle names its passes in the plural. */
  title?: string;
  orgName: string;
  /** The org's note with a removal. */
  message?: string | null | undefined;
  /** The portal: where My passes lives. */
  myPassesHref?: string | undefined;
  signin?: EndedSignIn | undefined;
  /** The org's own contact; PassBook's platform fallback never shows. */
  support?: HolderSupport | null | undefined;
}) {
  const contact = support && !support.platform ? support : null;
  const contactHref = contact?.email ? `mailto:${contact.email}` : contact?.url;
  const action = myPassesHref ? (
    <a
      href={myPassesHref}
      className={`${buttonVariants({ variant: 'primary', size: 'lg' })} ${BTN}`}
    >
      <WalletCards aria-hidden />
      {HOLDER_COPY.goToMyPasses}
    </a>
  ) : signin ? (
    signin.state ? (
      <p className="text-sm font-medium text-fg-strong">
        {signin.state === 'sent' ? HOLDER_COPY.sendAgainSent : HOLDER_COPY.sendAgainWait}
      </p>
    ) : (
      <form method="post" action={signin.action}>
        <button
          type="submit"
          className={`${buttonVariants({ variant: 'primary', size: 'lg' })} ${BTN}`}
        >
          <WalletCards aria-hidden />
          {HOLDER_COPY.emailMyPasses}
        </button>
      </form>
    )
  ) : undefined;
  return (
    <div role="status">
      <StateView
        size="inline"
        {...ENDED_STATE}
        title={title ?? HOLDER_COPY.endedPassTitle[state]}
        line={
          <>
            {HOLDER_COPY.askForNew(orgName)}
            {state === 'removed' && message ? (
              <span className="block [overflow-wrap:anywhere]">{message}</span>
            ) : null}
          </>
        }
        action={action}
        secondary={
          contactHref ? (
            <a
              href={contactHref}
              className={`${buttonVariants({ variant: 'outline', size: 'lg' })} ${BTN}`}
            >
              {HOLDER_COPY.contact(orgName)}
            </a>
          ) : undefined
        }
      />
    </div>
  );
}
