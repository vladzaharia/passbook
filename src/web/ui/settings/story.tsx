import { useState } from 'react';
import { Input } from '../input.tsx';
import { Label } from '../label.tsx';
import { SwitchRow } from '../switch-row.tsx';
import { ArrangementGallery } from './arrangement-gallery.tsx';
import {
  ARRANGEMENTS,
  CUSTOMER_VIEW,
  GROUP_TITLES,
  PRESET_OUTCOMES,
  presetCards,
} from './fixtures.ts';
import { PresetGallery } from './preset-gallery.tsx';
import { PreviewFrame } from './preview-frame.tsx';
import { SecurityCard } from './security-card.tsx';
import { SettingsSheet } from './settings-sheet.tsx';
import { MarqueeThumb } from './story-marquee.tsx';
import type { SettingsView } from './types.ts';

const TABS = ['Ready', 'In', 'Out', 'Value', 'Hold', 'Desk', 'Review'].map((label) => ({
  value: label.toLowerCase(),
  label,
}));

const MODULE_ROWS = [
  { label: 'Clock', on: true },
  { label: 'Next event', on: true },
  { label: 'Announcements', on: false },
  { label: 'Wi-Fi code', on: false },
] as const;
const FIELD_VALUES: Record<string, string> = {
  verdict: 'Welcome',
  words: 'Thanks for coming',
  routes: 'Door 1, Door 2',
  timing: '2 min',
};

export function SettingsKitStory({ narrow = false }: { narrow?: boolean }) {
  const [view, setView] = useState<SettingsView>(CUSTOMER_VIEW);
  const [dirty, setDirty] = useState(true);
  const [tab, setTab] = useState('in');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [showing, setShowing] = useState<'saved' | 'unsaved'>('unsaved');
  const [playKey, setPlayKey] = useState<string>();
  const [arrangement, setArrangement] = useState('operator-customer');
  const flip = (key: string, source: 'device' | 'preset') =>
    setView((v) => ({
      ...v,
      groups: v.groups.map((g) => (g.key === key ? { ...g, source } : g)),
    }));
  const preview = (
    <PreviewFrame
      title="As guests see it"
      tabs={TABS}
      tab={tab}
      onTab={setTab}
      theme={theme}
      onTheme={setTheme}
      draft={dirty ? { showing, onChange: setShowing } : undefined}
      autoReadout="Auto · now Landscape 1920×1080"
      playKey={playKey}
    >
      {(step) => <MarqueeThumb id="validator" outcome="ok" step={step} state={tab} />}
    </PreviewFrame>
  );
  return (
    <div className="mx-auto max-w-7xl p-4" data-narrow={narrow || undefined}>
      {/* The story has no sidebar: the bar's lg:left-60 comes from the host layout, not the kit. */}
      <style>{'.wl-bar{left:0 !important}'}</style>
      <SettingsSheet
        view={view}
        header={
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-fg-strong">Front counter screen</h1>
            <span className="text-sm text-fg-muted">This device · Spring Gala</span>
          </div>
        }
        titles={GROUP_TITLES}
        fieldTitles={{ idle: 'Idle after', hold: 'Hold' }}
        look={
          <PresetGallery
            label="Look"
            outcomes={PRESET_OUTCOMES}
            presets={presetCards((id, outcome) => <MarqueeThumb id={id} outcome={outcome} />)}
            current={{ id: 'validator', edited: true }}
            onApply={(id) => {
              setPlayKey(id);
              setDirty(true);
            }}
          />
        }
        summary={(key) =>
          `${GROUP_TITLES[key]} follows ${view.groups.find((g) => g.key === key)?.parentSource ?? 'default'}`
        }
        renderGroup={(key) =>
          key === 'screen' ? (
            <>
              <SwitchRow label="Buddy" checked onCheckedChange={() => setDirty(true)} />
              <ArrangementGallery
                label="Arrangement"
                arrangements={ARRANGEMENTS}
                value={arrangement}
                onValueChange={(id) => {
                  setArrangement(id);
                  setDirty(true);
                }}
              />
            </>
          ) : key === 'modules' ? (
            <div className="flex flex-col gap-4">
              {MODULE_ROWS.map((m) => (
                <SwitchRow
                  key={m.label}
                  label={m.label}
                  checked={m.on}
                  onCheckedChange={() => setDirty(true)}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`f-${key}`}>{GROUP_TITLES[key]}</Label>
              <Input
                id={`f-${key}`}
                defaultValue={FIELD_VALUES[key] ?? ''}
                onChange={() => setDirty(true)}
              />
            </div>
          )
        }
        gate={() => ({
          label: 'Included from Backstage',
          actionLabel: 'Upgrade to Backstage',
          onAction: () => {},
        })}
        preview={preview}
        previewTitle="As guests see it"
        security={
          <SecurityCard
            title="Security"
            rows={[
              {
                key: 'exit',
                label: 'Exit role',
                source: 'session',
                control: <Input aria-label="Exit role" defaultValue="Manager" />,
                effective: [
                  { label: 'Exit', value: 'Manager', sources: ['session'], rule: 'strictest' },
                ],
              },
            ]}
            dirty={false}
            onSave={() => {}}
            onDiscard={() => {}}
          />
        }
        onOverride={(key) => {
          flip(key, 'device');
          setDirty(true);
        }}
        onReset={(key) => {
          flip(key, 'preset');
          setDirty(true);
        }}
        onResetAll={() => setView(CUSTOMER_VIEW)}
        dirty={dirty}
        changes={2}
        onSave={() => setDirty(false)}
        onDiscard={() => setDirty(false)}
      />
    </div>
  );
}
