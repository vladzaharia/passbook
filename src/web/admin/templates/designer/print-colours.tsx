import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Input, SegmentedControl } from '../../../ui/index.ts';
import { parseColor, toHex } from './contrast.ts';
import { useCommit } from './print-commit.ts';
import type { PrintLook } from './print-look.ts';

type Palette = 'pass' | 'brand' | { bg: string; fg: string; accent: string };
type Mode = 'pass' | 'brand' | 'custom';
const KEYS = [
  ['bg', COPY.background],
  ['fg', COPY.text],
  ['accent', COPY.accent],
] as const;

const modeOf = (p: unknown): Mode =>
  p === 'brand' ? 'brand' : p && typeof p === 'object' ? 'custom' : 'pass';

function Swatch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const ok = parseColor(value) !== null;
  const { props, nonce } = useCommit((v) => {
    const rgb = parseColor(v);
    if (!rgb) return false;
    if (toHex(rgb) !== value) onChange(toHex(rgb));
    return undefined;
  });
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={`${label} swatch`}
        className="dz-swatch"
        value={ok ? value : '#000000'}
        onChange={(e) => onChange(e.target.value)}
      />
      <Input
        aria-label={label}
        className="w-28 font-mono"
        {...props}
        key={`${value}:${nonce}`}
        defaultValue={value}
        maxLength={7}
      />
    </div>
  );
}

/** Pass colours, the organization's brand, or three of the org's own. */
export function PrintColours({
  palette,
  look,
  hasBrand,
  onPick,
}: {
  palette: unknown;
  look: PrintLook;
  /** The organization sets brand colours. */
  hasBrand: boolean;
  onPick: (palette: Palette | null) => void;
}) {
  const mode = modeOf(palette);
  const custom =
    mode === 'custom'
      ? (palette as { bg: string; fg: string; accent: string })
      : { bg: look.colours.pass.bg, fg: look.colours.pass.fg, accent: look.colours.pass.label };
  return (
    <div className="flex flex-col gap-3">
      <SegmentedControl
        label={COPY.section.colours}
        value={mode}
        options={[
          { value: 'pass', label: COPY.palettePass },
          { value: 'brand', label: COPY.paletteBrand, ...(hasBrand ? {} : { disabled: true }) },
          { value: 'custom', label: COPY.paletteCustom },
        ]}
        onValueChange={(m: Mode) => onPick(m === 'custom' ? custom : m === 'pass' ? null : m)}
      />
      {mode === 'custom' ? (
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {KEYS.map(([key, label]) => (
            <Swatch
              key={key}
              label={label}
              value={custom[key]}
              onChange={(hex) => onPick({ ...custom, [key]: hex })}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
