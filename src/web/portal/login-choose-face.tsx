import { SIGN_IN_CARD_COPY } from '@/shared/copy/login-reasons.ts';
import { Button } from '../ui/index.ts';
import { goTo } from './goto.ts';

export interface Choice {
  id: string;
  label: string;
  /** Already checked: a same-origin /auth/ path. */
  path: string;
}

/** Two or more ways in: one button per provider, then the email link, then a way back. */
export function ChooseFace({
  providers,
  email,
  busy,
  onEmail,
  onBack,
}: {
  providers: Choice[];
  email: boolean;
  busy: boolean;
  onEmail: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col justify-center gap-3">
      {providers.map((p, i) => (
        <Button
          key={p.id}
          className="w-full"
          variant={i === 0 ? 'primary' : 'outline'}
          onClick={() => goTo(p.path)}
        >
          {p.label}
        </Button>
      ))}
      {email ? (
        <Button
          className="w-full"
          variant="outline"
          loading={busy}
          disabled={busy}
          onClick={onEmail}
        >
          {SIGN_IN_CARD_COPY.emailLink}
        </Button>
      ) : null}
      <Button variant="link" className="mt-1 self-center" onClick={onBack}>
        {SIGN_IN_CARD_COPY.useAnotherEmail}
      </Button>
    </div>
  );
}
