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
  SAMPLE,
} from './fixtures.ts';
import { PresetGallery } from './preset-gallery.tsx';
import { PreviewFrame } from './preview-frame.tsx';
import { SecurityCard } from './security-card.tsx';
import { SettingsSheet } from './settings-sheet.tsx';
import type { PreviewStep, SettingsView } from './types.ts';

const TABS = ['Ready', 'In', 'Out', 'Value', 'Hold', 'Desk', 'Review'].map((label) => ({
  value: label.toLowerCase(),
  label,
}));

// A stand-in for a kind's real exported Preview: each kind swaps its own renderer in.
function SampleFace({ step, outcome = 'ok' }: { step: PreviewStep; outcome?: string }) {
  return (
    <div
      data-sample-face
      className="flex h-full min-h-40 w-full flex-col items-center justify-center gap-1 bg-surface-raised p-3 text-center"
    >
      {step === 'verdict' ? (
        <>
          {outcome === 'ok' ? (
            <>
              <span className="text-lg font-semibold text-fg-strong">Welcome, {SAMPLE.holder}</span>
              <span className="text-sm text-fg-muted">
                {SAMPLE.pass} · {SAMPLE.value}
              </span>
            </>
          ) : (
            <>
              <span className="text-lg font-semibold text-danger">Not valid</span>
              <span className="text-sm text-fg-muted">{SAMPLE.holder}</span>
            </>
          )}
        </>
      ) : (
        <span className="text-sm text-fg-muted">{step === 'idle' ? 'Ready' : 'Reading'}</span>
      )}
    </div>
  );
}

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
      {(step) => <SampleFace step={step} />}
    </PreviewFrame>
  );
  return (
    <div className="mx-auto max-w-7xl p-4" data-narrow={narrow || undefined}>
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
            presets={presetCards((_id, outcome) => <SampleFace step="verdict" outcome={outcome} />)}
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
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`f-${key}`}>{GROUP_TITLES[key]}</Label>
              <Input id={`f-${key}`} defaultValue="Priya N." onChange={() => setDirty(true)} />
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
