import { EMAIL_TOKENS, THEME_COLOR } from '@/generated/resolved-tokens.ts';
import { PASS_SETUP_COPY } from '@/shared/copy/pass-setup.ts';
import { scanLine } from '@/shared/copy/scan.ts';
import { Button } from '@/web/ui/index.ts';
import { ColorField } from '../orgs/color-field.tsx';
import { DIGIT_DEFAULT, DIGIT_THEMES, type DigitTheme, digitColourOn } from './digit-colour.ts';
import { SourceTag } from './source-tag.tsx';

const COPY = PASS_SETUP_COPY.brand.digits;

function Sample({ theme, value }: { theme: DigitTheme; value: string }) {
  const { colour } = digitColourOn(theme, value);
  const ink = EMAIL_TOKENS[theme].strong;
  const group = (letters: string) =>
    [...letters].map((c, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a fixed sample string
      <span key={i} style={{ color: /\d/.test(c) ? colour : ink }}>
        {c}
      </span>
    ));
  return (
    <div
      role="img"
      aria-label={`${COPY[theme]}: X7H5 X9JF`}
      data-testid={`digit-sample-${theme}`}
      style={{ background: THEME_COLOR[theme] }}
      className="flex-1 rounded-md border border-border px-3 py-2 font-mono text-lg font-semibold tracking-wider"
    >
      {group('X7H5')} {group('X9JF')}
    </div>
  );
}

/** The pass code digit colour: the field, Use default and the sample on both themes with the 4.5:1 rule. */
export function DigitColourField({
  value,
  error,
  canEdit,
  onChange,
}: {
  value: string;
  error?: string | undefined;
  canEdit: boolean;
  onChange: (value: string) => void;
}) {
  const faint = DIGIT_THEMES.filter((t) => digitColourOn(t, value).faint);
  return (
    <div className="flex flex-col gap-3">
      <ColorField
        label={COPY.label}
        value={value}
        fallback={DIGIT_DEFAULT.light}
        empty={COPY.empty}
        error={error}
        tag={<SourceTag source={value ? 'org' : 'passbook'} />}
        onChange={(c) => canEdit && onChange(c)}
      />
      {canEdit && value ? (
        <Button variant="outline" size="sm" className="self-start" onClick={() => onChange('')}>
          {COPY.reset}
        </Button>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        {DIGIT_THEMES.map((t) => (
          <Sample key={t} theme={t} value={value} />
        ))}
      </div>
      {faint.length ? (
        <p role="status" className="m-0 text-sm text-fg-muted">
          {scanLine(COPY.faint, { themes: faint.join(' and ') })}
        </p>
      ) : null}
    </div>
  );
}
