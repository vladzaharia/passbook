import { useRef } from 'react';
import { BRAND as BADGEIN } from '@/generated/brand-marks/badgein.ts';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { BrandPill } from '../../ui/brand-mark.tsx';
import { CodeField, crockfordCode } from '../../ui/code-field.tsx';
import { FormField, Input } from '../../ui/index.ts';

const SETUP_CODE_LENGTH = 8;

/** The setup code, as typed or prefilled. Never marked for the step-up draft: it is not stored. */
export function CodeStep({
  code,
  onCode,
  error,
}: {
  code: string;
  onCode: (code: string) => void;
  error?: string | undefined;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-3">
      <FormField label={BADGE_SETUP_COPY.codeTitle} error={error}>
        {(control) => (
          <CodeField
            id={control.id}
            value={code}
            onChange={(v) => onCode(crockfordCode(v, SETUP_CODE_LENGTH))}
            length={SETUP_CODE_LENGTH}
            group={4}
            alphabet="crockford"
            autoComplete="off"
            invalid={control['aria-invalid'] === true}
            describedBy={control['aria-describedby']}
            inputRef={ref}
          />
        )}
      </FormField>
      <p className="text-xs text-fg-muted">
        {BADGE_SETUP_COPY.codeFooter.replace('{host}', window.location.host)}
      </p>
    </div>
  );
}

/** Two masked PIN fields; the page's form submits them. */
export function PinStep({
  pin,
  again,
  onPin,
  onAgain,
  error,
  formId,
  onSubmit,
}: {
  pin: string;
  again: string;
  onPin: (v: string) => void;
  onAgain: (v: string) => void;
  error?: string | undefined;
  formId: string;
  onSubmit: () => void;
}) {
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  return (
    <form
      id={formId}
      className="relative flex max-w-xs flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <span className="absolute -top-11 right-0 flex h-6 items-center">
        <BrandPill brand={BADGEIN} />
      </span>
      <FormField label={BADGE_SETUP_COPY.pinTitle} error={error}>
        {(control) => (
          <Input
            {...control}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => onPin(digits(e.target.value))}
          />
        )}
      </FormField>
      <FormField label={BADGE_SETUP_COPY.pinAgain}>
        {(control) => (
          <Input
            {...control}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={again}
            onChange={(e) => onAgain(digits(e.target.value))}
          />
        )}
      </FormField>
    </form>
  );
}
