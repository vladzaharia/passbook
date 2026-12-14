import { Mail, MailX } from 'lucide-react';
import { ChoiceGroup, FormField, Input } from '../../ui/index.ts';

/** Holder: an optional email, and whether to send the pass there now. */
export function HolderStep({
  email,
  onEmail,
  error,
  valid,
  send,
  onSend,
}: {
  email: string;
  onEmail: (email: string) => void;
  error: string | undefined;
  valid: boolean;
  send: boolean;
  onSend: (send: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <FormField
        label={
          <>
            Holder email{' '}
            <span aria-hidden className="font-normal text-fg-subtle">
              Optional
            </span>
          </>
        }
        error={error}
      >
        {(c) => (
          <Input
            {...c}
            type="email"
            data-tour="np-email"
            autoComplete="off"
            value={email}
            onChange={(e) => onEmail(e.target.value)}
          />
        )}
      </FormField>
      <ChoiceGroup
        label="Send"
        idPrefix="holder-send"
        value={send ? 'email' : 'none'}
        onChange={(v) => onSend(v === 'email')}
        sections={[
          {
            options: [
              {
                value: 'email',
                label: 'Email it now',
                icon: Mail,
                ...(valid
                  ? {}
                  : { tag: { icon: MailX, text: 'Needs a holder email', tone: 'warn' as const } }),
              },
              { value: 'none', label: 'Do not send', icon: MailX },
            ],
          },
        ]}
      />
    </div>
  );
}
