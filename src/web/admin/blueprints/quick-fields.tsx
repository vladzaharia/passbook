import { ImageIcon, Palette, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ACCENT_PRESETS } from '@/shared/accent-presets.ts';
import { TEMPLATE_BRAND_COPY } from '@/shared/copy/template-brand.ts';
import type { DraftAsset } from '@/shared/designer-ops/doc.ts';
import { ErrorLine } from '../../ui/error-line.tsx';
import { Button, FileDrop, FormField, IconButton, Select } from '../../ui/index.ts';
import { SourceTag } from '../brand/source-tag.tsx';
import { MAX_ASSET_BYTES, TOO_BIG } from '../passes/png.ts';
import { parseColor, type Rgb, toHex } from '../templates/designer/contrast.ts';
import { Block } from './block.tsx';
import { ColourTiles } from './colour-tiles.tsx';
import './blueprints.css';
import { type Choices, logoColors, placeLogo } from './quick-setup.ts';

/** A preview address for the chosen file; empty where the browser has none. */
const objectUrl = (file: Blob) =>
  typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';

const COPY = TEMPLATE_BRAND_COPY.designer;

/** Offered until a logo brings its own. */
export const PRESETS: { name: string; rgb: Rgb }[] = ACCENT_PRESETS.map((p) => ({
  name: p.name,
  rgb: parseColor(p.hex) as Rgb,
}));
const presetName = (c: Rgb) => PRESETS.find((p) => toHex(p.rgb) === toHex(c))?.name;
/** A colour's name: an offered one by name, any other by its hex. */
export const colourName = (c: Rgb) => presetName(c) ?? toHex(c);

/** What the organization already sets, and whether this person may write the organization's brand. */
export interface OrgBrandInfo {
  logoUrl: string | null;
  colors: Rgb | null;
  canWrite: boolean;
}

export interface QuickState {
  /** The part is the template's own although the organization sets one. */
  override: { logo: boolean; colors: boolean };
  setOverride: (part: 'logo' | 'colors', on: boolean) => void;
  goal: number | undefined;
  currency: string | undefined;
  setGoal: (goal: number | undefined) => void;
  setCurrency: (code: string | undefined) => void;
  logo: { asset: DraftAsset; url: string; name: string; file: File } | null;
  color: Rgb | undefined;
  swatches: Rgb[];
  problem: string | undefined;
  touched: boolean;
  takeLogo: (file: File) => Promise<void>;
  clearLogo: () => void;
  pick: (color: Rgb | undefined) => void;
}

/** Logo and colour: a dropped logo offers its own colours, and the first one is taken. */
export function useQuickFields(): QuickState {
  const [logo, setLogo] = useState<QuickState['logo']>(null);
  const [color, setColor] = useState<Rgb | undefined>(undefined);
  const [swatches, setSwatches] = useState<Rgb[]>(PRESETS.map((p) => p.rgb));
  const [problem, setProblem] = useState<string>();
  const [goal, setGoal] = useState<number>();
  const [currency, setCurrency] = useState<string>();
  const [override, setOverrides] = useState({ logo: false, colors: false });
  const url = logo?.url;
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);

  async function takeLogo(file: File) {
    setProblem(undefined);
    if (file.size > MAX_ASSET_BYTES) return setProblem(TOO_BIG);
    const placed = await placeLogo(file);
    if (!placed.ok) return setProblem(placed.message);
    const found = await logoColors(file);
    setLogo({ asset: placed.asset, url: objectUrl(file), name: file.name, file });
    if (found.length > 0) setSwatches(found);
    if (found[0]) setColor(found[0]);
  }

  return {
    override,
    setOverride: (part, on) => {
      setOverrides((o) => ({ ...o, [part]: on }));
      if (!on && part === 'logo') setLogo(null);
      if (!on && part === 'colors') setColor(undefined);
    },
    logo,
    color,
    swatches,
    problem,
    goal,
    currency,
    setGoal,
    setCurrency,
    touched: logo !== null || color !== undefined || goal !== undefined || currency !== undefined,
    takeLogo,
    clearLogo: () => {
      setLogo(null);
      setSwatches(PRESETS.map((p) => p.rgb));
      setProblem(undefined);
    },
    pick: setColor,
  };
}

/** A part the organization sets: shown as it is, with the way to keep the template's own. */
function FromOrg({ children, onOverride }: { children: React.ReactNode; onOverride: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface-sunken p-2">
      {children}
      <SourceTag source="org" label={COPY.fromOrg} />
      <Button variant="link" size="sm" className="ml-auto" onClick={onOverride}>
        {COPY.override}
      </Button>
    </div>
  );
}

/** Under a part the organization sets: the way back to the organization's. */
function backToOrg(state: QuickState, part: 'logo' | 'colors', orgSets: boolean) {
  return orgSets ? (
    <Button
      variant="link"
      size="sm"
      className="self-start"
      onClick={() => state.setOverride(part, false)}
    >
      {COPY.useOrg}
    </Button>
  ) : null;
}

export function QuickFields({
  state,
  choices,
  org,
}: {
  state: QuickState;
  choices: Choices;
  org: OrgBrandInfo;
}) {
  const { logo, color, swatches } = state;
  const logoFromOrg = org.logoUrl !== null && !state.override.logo;
  const colorFromOrg = org.colors !== null && !state.override.colors;
  return (
    <div className="flex flex-col gap-5">
      <Block icon={ImageIcon} title="Logo" id="bp-logo">
        {logoFromOrg ? (
          <FromOrg onOverride={() => state.setOverride('logo', true)}>
            <img src={org.logoUrl ?? ''} alt="" className="h-10 max-w-24 object-contain" />
          </FromOrg>
        ) : (
          <div className="flex flex-col gap-1.5">
            {logo ? (
              <div className="flex items-center gap-3 rounded-md border border-border bg-surface-sunken p-2">
                {logo.url ? (
                  <img src={logo.url} alt="" className="h-10 max-w-24 object-contain" />
                ) : null}
                <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">{logo.name}</span>
                <IconButton
                  label="Remove logo"
                  icon={<X aria-hidden />}
                  variant="ghost"
                  onClick={state.clearLogo}
                />
              </div>
            ) : (
              <FileDrop
                accept=".png,image/png"
                maxBytes={MAX_ASSET_BYTES}
                label="Choose a PNG logo"
                invalid={Boolean(state.problem)}
                className="[&_.wl-file-drop]:py-4"
                onFiles={([file]) => file && void state.takeLogo(file)}
              />
            )}
            {state.problem ? <ErrorLine>{state.problem}</ErrorLine> : null}
          </div>
        )}
        {!logoFromOrg ? backToOrg(state, 'logo', org.logoUrl !== null) : null}
      </Block>
      <Block icon={Palette} title="Colour" id="bp-colour">
        {colorFromOrg ? (
          <FromOrg onOverride={() => state.setOverride('colors', true)}>
            <span
              aria-hidden
              className="size-8 rounded-full border border-border-strong"
              style={{ background: org.colors ? toHex(org.colors) : undefined }}
            />
          </FromOrg>
        ) : (
          <>
            <ColourTiles
              colours={swatches.map((rgb) => ({ name: colourName(rgb), rgb }))}
              value={color}
              onPick={state.pick}
            />
            {backToOrg(state, 'colors', org.colors !== null)}
          </>
        )}
      </Block>
      {choices.goal || choices.currency ? (
        <Block icon={SlidersHorizontal} title="Details" id="bp-details">
          {choices.goal ? (
            <FormField label="Stamps for a reward">
              {(c) => (
                <Select
                  {...c}
                  value={String(state.goal ?? choices.goal?.value)}
                  onValueChange={(v) => state.setGoal(Number(v))}
                  options={Array.from(
                    { length: (choices.goal?.max ?? 0) - (choices.goal?.min ?? 0) + 1 },
                    (_, i) => {
                      const n = (choices.goal?.min ?? 0) + i;
                      return { value: String(n), label: String(n) };
                    },
                  )}
                />
              )}
            </FormField>
          ) : null}
          {choices.currency ? (
            <FormField label="Currency">
              {(c) => (
                <Select
                  {...c}
                  value={state.currency ?? choices.currency?.value}
                  onValueChange={state.setCurrency}
                  options={(choices.currency?.options ?? []).map((o) => ({ value: o, label: o }))}
                />
              )}
            </FormField>
          ) : null}
        </Block>
      ) : null}
    </div>
  );
}
