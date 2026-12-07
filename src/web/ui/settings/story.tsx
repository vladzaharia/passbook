import { useState } from 'react';
import { Input } from '../input.tsx';
import { Label } from '../label.tsx';
import { SwitchRow } from '../switch-row.tsx';
import { ArrangementGallery } from './arrangement-gallery.tsx';
import { ModulesEditor } from './editors.tsx';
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
import { DemoSelect, KIOSK_LOOKS } from './story-controls.tsx';
import { MarqueeThumb } from './story-marquee.tsx';
import type { SettingsView } from './types.ts';

const TABS = ['Ready', 'In', 'Out', 'Value', 'Hold', 'Desk', 'Review'].map((label) => ({
  value: label.toLowerCase(),
  label,
}));

const MODULES = [
  { key: 'clock', label: 'Clock', on: true },
  { key: 'next', label: 'Next event', on: true },
  { key: 'news', label: 'Announcements', on: false },
  { key: 'wifi', label: 'Wi-Fi code', on: false },
];
/** The inherited line: what the group resolves to, never the source (the chip already says it). */
const FIELD_VALUES: Record<string, string> = {
  verdict: 'Welcome',
  words: 'Thanks for coming',
  routes: 'Door 1, Door 2',
  timing: '2 min',
};
const DIGEST: Record<string, string> = {
  modules: 'Clock, Next event',
  verdict: 'Welcome',
  timing: 'Idle 45 s, hold 8 s',
  screen: 'Buddy on, Operator and guest',
};

export function SettingsKitStory({ narrow = false }: { narrow?: boolean }) {
  const [view, setView] = useState<SettingsView>(CUSTOMER_VIEW);
  const [dirty, setDirty] = useState(true);
  const [tab, setTab] = useState('in');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [showing, setShowing] = useState<'saved' | 'unsaved'>('unsaved');
  const [playKey, setPlayKey] = useState<string>();
  const [arrangement, setArrangement] = useState('operator-customer');
  const [modules, setModules] = useState(MODULES);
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
          <div className="flex flex-col gap-6">
            <PresetGallery
              label="Kiosk look"
              outcomes={[]}
              presets={KIOSK_LOOKS.map(([id, label, summary]) => ({
                id,
                label,
                summary,
                replaces: [
                  { key: 'modules', label: 'Modules' },
                  { key: 'words', label: 'Words' },
                ],
              }))}
              current={{ id: 'gym_front_door', edited: true }}
              onApply={() => setDirty(true)}
            />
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
          </div>
        }
        summary={(key) => DIGEST[key] ?? FIELD_VALUES[key]}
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
            <ModulesEditor
              label={GROUP_TITLES.modules ?? 'Modules'}
              rows={modules}
              onChange={(k, on) => {
                setModules((rows) => rows.map((r) => (r.key === k ? { ...r, on } : r)));
                setDirty(true);
              }}
            />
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
          href: '#plans',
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
                control: (
                  <DemoSelect
                    label="Exit role"
                    options={['Anyone', 'Staff', 'Manager']}
                    initial="Manager"
                  />
                ),
                effective: [
                  { label: 'Exit', value: 'Manager', sources: ['session'], rule: 'strictest' },
                ],
              },
              {
                key: 'direction',
                label: 'Direction',
                source: 'org',
                control: (
                  <DemoSelect label="Direction" options={['In', 'Out', 'Both']} initial="Both" />
                ),
                error: 'Out and Both need Track in/out on this session.',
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
