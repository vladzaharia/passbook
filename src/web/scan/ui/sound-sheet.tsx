import { Play, Smartphone, Volume2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Switch } from '../../ui/switch.tsx';
import type { Tone } from '../machine/types.ts';
import { buzz, canBuzz, setVibration, vibrationOn } from '../platform/haptics.ts';
import { sound } from '../sound/player.ts';
import { volume as savedVolume, setVolume as saveVolume } from '../sound/volume.ts';
import { SheetFrame } from './sheet-frame.tsx';
import './sound-sheet.css';

const CUES: { label: string; tone: Tone; kind: string; garnish?: 'click' }[] = [
  { label: 'Checked in', tone: 'ok', kind: 'ok' },
  { label: 'Not valid', tone: 'refused', kind: 'refused' },
  { label: 'Needs a manager', tone: 'heads_up', kind: 'heads_up' },
  { label: 'LiveCode verified', tone: 'reward', kind: 'ok', garnish: 'click' },
];

/** Sound, volume and vibration on one sheet, with each cue to play. Opened from the menu. */
export function SoundSheet({
  on,
  onToggle,
  onClose,
}: {
  on: boolean;
  onToggle: (value: boolean) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [volume, setVolume] = useState(savedVolume);
  const [vibrate, setVibrate] = useState(vibrationOn);
  const buzzes = canBuzz();
  return (
    <SheetFrame
      label="Sound"
      onClose={onClose}
      header={<h2 className="scan-sound-title">Sound</h2>}
    >
      <ul className="scan-sound-list" data-testid="scan-sound-sheet">
        <li>
          <Volume2 aria-hidden size={22} />
          <label htmlFor={`${id}-on`}>Sound</label>
          <Switch id={`${id}-on`} checked={on} onCheckedChange={onToggle} />
        </li>
        <li>
          <Volume2 aria-hidden size={22} />
          <label htmlFor={`${id}-vol`}>Volume</label>
          <input
            id={`${id}-vol`}
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            disabled={!on}
            aria-valuetext={`${Math.round(volume * 100)}%`}
            onChange={(e) => {
              const next = Number(e.target.value) / 100;
              saveVolume(next);
              setVolume(next);
            }}
          />
        </li>
        {buzzes ? (
          <li>
            <Smartphone aria-hidden size={22} />
            <label htmlFor={`${id}-vib`}>Vibration</label>
            <Switch
              id={`${id}-vib`}
              checked={vibrate}
              onCheckedChange={(next) => {
                setVibration(next);
                setVibrate(next);
                if (next) buzz('ok');
              }}
            />
          </li>
        ) : null}
      </ul>
      <h3 className="scan-sound-cues">Cues</h3>
      <ul className="scan-sound-list">
        {CUES.map((cue) => (
          <li key={cue.label}>
            <Volume2 aria-hidden size={22} />
            <span>{cue.label}</span>
            <button
              type="button"
              aria-label={`Play ${cue.label}`}
              disabled={!on}
              onClick={() => {
                sound.unlock();
                sound.play(cue.tone, cue.garnish ? { garnish: cue.garnish } : {});
                buzz(cue.kind);
              }}
            >
              <Play aria-hidden size={22} />
            </button>
          </li>
        ))}
      </ul>
    </SheetFrame>
  );
}
