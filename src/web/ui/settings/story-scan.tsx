import { useState } from 'react';
import { Input } from '../input.tsx';
import { ArrangementGallery } from './arrangement-gallery.tsx';
import { HowToScanEditor, type ToggleRow } from './editors.tsx';
import { ARRANGEMENTS, PRESET_OUTCOMES } from './fixtures.ts';
import { OPERATOR_VIEW, SCAN_TITLES, SCANNER_VIEW } from './fixtures-scan.ts';
import { PresetGallery } from './preset-gallery.tsx';
import { PreviewFrame } from './preview-frame.tsx';
import { SecurityCard } from './security-card.tsx';
import { SettingsSheet } from './settings-sheet.tsx';
import type { SettingsView } from './types.ts';

const WAYS: ToggleRow[] = [
  { key: 'qr', label: 'QR code', on: true },
  { key: 'livecode', label: 'LiveCode', on: true },
  { key: 'nfc', label: 'NFC tag', on: false },
];
const SETUP_PRESETS = ['Front desk', 'Event night', 'Venue', 'Club', 'Conference', 'Gates'];
const LOBBY_TABS = ['Walk-in', 'Back soon', 'Offline', 'Locked'].map((label) => ({
  value: label.toLowerCase(),
  label,
}));

/** Scanner and Operator sheets: the same kit, different views. Story only. */
export function ScanStory({ kind }: { kind: 'scanner' | 'operator' }) {
  const base: SettingsView = kind === 'scanner' ? SCANNER_VIEW : OPERATOR_VIEW;
  const [view, setView] = useState(base);
  const [dirty, setDirty] = useState(true);
  const [ways, setWays] = useState(WAYS);
  const [arrangement, setArrangement] = useState('auto');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [tab, setTab] = useState('walk-in');
  const flip = (key: string, source: 'device' | 'session' | 'org') =>
    setView((v) => ({
      ...v,
      groups: v.groups.map((g) => (g.key === key ? { ...g, source } : g)),
    }));
  const owner = view.level === 'device' ? 'device' : 'session';
  return (
    <div className="mx-auto max-w-7xl p-4" data-story={kind}>
      <style>{'.wl-bar{left:0 !important}'}</style>
      <SettingsSheet
        view={view}
        header={
          <h1 className="min-h-9 text-xl font-semibold text-fg-strong">
            {kind === 'scanner' ? 'Door scanner' : 'Front desk'}
          </h1>
        }
        titles={SCAN_TITLES}
        look={
          <PresetGallery
            label="Look"
            outcomes={PRESET_OUTCOMES}
            presets={SETUP_PRESETS.map((label) => ({
              id: label.toLowerCase().replace(' ', '_'),
              label,
              preview: () => <span className="block p-2 text-xs text-fg-muted">{label}</span>,
              replaces: [
                { key: 'lookUp', label: 'Look up' },
                { key: 'camera', label: 'Camera' },
                { key: 'network', label: 'Network', security: 'cidr_subset' },
              ],
            }))}
            current={{
              id: kind === 'scanner' ? 'front_desk' : 'counter',
              edited: kind !== 'scanner',
            }}
            onApply={() => setDirty(true)}
          />
        }
        summary={(key) =>
          ({ lookUp: 'Allowed', camera: 'On', greenlight: 'On', acceptedCodes: 'QR, LiveCode' })[
            key
          ] ?? ''
        }
        renderGroup={(key) =>
          key === 'acceptedCodes' ? (
            <HowToScanEditor
              label={SCAN_TITLES.acceptedCodes ?? ''}
              rows={ways}
              onChange={(k, on) => {
                setWays((rows) => rows.map((r) => (r.key === k ? { ...r, on } : r)));
                setDirty(true);
              }}
            />
          ) : key === 'screen' ? (
            <ArrangementGallery
              label="Arrangement"
              arrangements={ARRANGEMENTS}
              value={arrangement}
              onValueChange={setArrangement}
            />
          ) : (
            <Input aria-label={SCAN_TITLES[key]} defaultValue={SCAN_TITLES[key]} />
          )
        }
        gate={() => ({
          label: 'Included from Standard',
          actionLabel: 'Compare plans',
          href: '#plans',
        })}
        preview={
          <PreviewFrame
            title="Preview"
            tabs={LOBBY_TABS}
            tab={tab}
            onTab={setTab}
            theme={theme}
            onTheme={setTheme}
            steps={false}
          >
            <div className="grid aspect-video place-items-center text-lg font-semibold text-fg-strong">
              {LOBBY_TABS.find((t) => t.value === tab)?.label}
            </div>
          </PreviewFrame>
        }
        security={
          <SecurityCard
            title="Security"
            rows={[
              {
                key: 'exit',
                label: 'Exit role',
                source: 'session',
                control: <Input aria-label="Exit role" defaultValue="Manager" />,
                note: 'Needs a manager.',
                effective: [
                  {
                    label: 'Exit',
                    value: 'Manager',
                    sources: ['org', 'session'],
                    rule: 'strictest',
                  },
                ],
              },
              {
                key: 'direction',
                label: 'Track in/out',
                source: 'org',
                control: <Input aria-label="Track in/out" defaultValue="Both" />,
                error: 'Track in/out is not allowed for a lobby.',
              },
              {
                key: 'approvals',
                label: 'Approvals',
                control: null,
                gate: {
                  label: 'Included from Standard',
                  actionLabel: 'Compare plans',
                  href: '#plans',
                },
              },
            ]}
            dirty={false}
            onSave={() => {}}
            onDiscard={() => {}}
          />
        }
        onOverride={(key) => {
          flip(key, owner);
          setDirty(true);
        }}
        onReset={(key) => {
          flip(key, 'org');
          setDirty(true);
        }}
        onResetAll={() => setView(base)}
        dirty={dirty}
        changes={1}
        onSave={() => setDirty(false)}
        onDiscard={() => setDirty(false)}
      />
    </div>
  );
}
