import { useState } from 'react';
import { Input } from '../input.tsx';
import { ArrangementGallery } from './arrangement-gallery.tsx';
import { HowToScanEditor, type ToggleRow } from './editors.tsx';
import { ARRANGEMENTS, PRESET_OUTCOMES } from './fixtures.ts';
import { OPERATOR_VIEW, SCAN_TITLES, SCANNER_VIEW } from './fixtures-scan.ts';
import { PresetGallery } from './preset-gallery.tsx';
import { SecurityCard } from './security-card.tsx';
import { SettingsSheet } from './settings-sheet.tsx';
import { DemoSelect } from './story-controls.tsx';
import type { SettingsView } from './types.ts';

const WAYS: ToggleRow[] = [
  { key: 'qr', label: 'QR code', on: true },
  { key: 'livecode', label: 'LiveCode', on: true },
  { key: 'nfc', label: 'NFC tag', on: false },
];
const SETUP_PRESETS: readonly [string, string][] = [
  ['Front desk', 'Look up, typed codes'],
  ['Event night', 'Camera, LiveCode, Call manager'],
  ['Venue', 'Camera, QR, Greenlight'],
  ['Club', 'Camera, Greenlight, Look up'],
  ['Conference', 'Look up, QR, Call manager'],
  ['Gates', 'Camera, codes, Greenlight'],
];
/** Scanner and Operator sheets: the same kit, different views. Story only. */
export function ScanStory({ kind }: { kind: 'scanner' | 'operator' }) {
  const base: SettingsView = kind === 'scanner' ? SCANNER_VIEW : OPERATOR_VIEW;
  const [view, setView] = useState(base);
  const [dirty, setDirty] = useState(true);
  const [ways, setWays] = useState(WAYS);
  const [arrangement, setArrangement] = useState('auto');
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
        fieldTitles={{ mode: 'Mode', perHour: 'Per hour' }}
        look={
          <PresetGallery
            label="Look"
            outcomes={PRESET_OUTCOMES}
            presets={SETUP_PRESETS.map(([label, summary]) => ({
              id: label.toLowerCase().replace(' ', '_'),
              label,
              summary,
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
                control: <DemoSelect label="Track in/out" options={['On', 'Off']} initial="On" />,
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
