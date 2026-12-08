import { Plus, X } from 'lucide-react';
import {
  BRIGHTNESS_MODES,
  type BrightnessMode,
  MAX_SLEEP_WINDOWS,
  type SleepWindow,
} from '../../../shared/contracts/screen-brightness.ts';
import { BRIGHTNESS_COPY } from '../../../shared/copy/screen-brightness.ts';
import { zoneLabel } from '../../lib/timezones.ts';
import { Button } from '../button.tsx';
import { CheckboxField } from '../checkbox.tsx';
import { FormField } from '../field.tsx';
import { IconButton } from '../icon-button.tsx';
import { Input } from '../input.tsx';
import { NumberField } from '../number-field.tsx';
import { SegmentedControl } from '../segmented-control.tsx';
import { SourceChip } from './source-chip.tsx';
import type { Source } from './types.ts';

/** An edit draft of the shared BrightnessSettings object: a number is null while its field is empty. */
export interface BrightnessDraft {
  mode: BrightnessMode;
  ready: number | null;
  idle: number | null;
  fixed: number | null;
  idleAfterMin: number | null;
  sleep: SleepWindow[];
}

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const C = BRIGHTNESS_COPY;

/** The Brightness group's fields, shared by every screen that has one: mode, the two automatic levels, the fixed level, the idle dwell and sleep windows. */
export function BrightnessEditor({
  value,
  error,
  source,
  timeZone,
  onChange,
}: {
  value: BrightnessDraft;
  /** Where the shown values come from; the chip sits above the mode. Callers inside a kit SettingsGroup must not pass it: the group header already shows the chip. */
  source?: Source;
  /** The zone sleep hours are read in, shown on the Sleep hours label. */
  timeZone?: string;
  error: string | undefined;
  onChange: (next: BrightnessDraft) => void;
}) {
  const set = (patch: Partial<BrightnessDraft>) => onChange({ ...value, ...patch });
  const setWindow = (i: number, patch: Partial<BrightnessDraft['sleep'][number]>) =>
    set({ sleep: value.sleep.map((w, j) => (j === i ? { ...w, ...patch } : w)) });
  const pct = (label: string, key: 'ready' | 'idle' | 'fixed') => (
    <FormField label={label}>
      {(p) => (
        <NumberField {...p} unit="%" value={value[key]} onValueChange={(n) => set({ [key]: n })} />
      )}
    </FormField>
  );
  const idleAfter = (
    <FormField label={C.idleAfter}>
      {(p) => (
        <NumberField
          {...p}
          unit={C.idleAfterUnit}
          value={value.idleAfterMin}
          onValueChange={(idleAfterMin) => set({ idleAfterMin })}
        />
      )}
    </FormField>
  );
  return (
    <div className="grid gap-4">
      {source ? (
        <div>
          <SourceChip source={source} />
        </div>
      ) : null}
      <SegmentedControl
        label={C.mode}
        className="justify-self-start"
        options={BRIGHTNESS_MODES.map((m) => ({ value: m, label: C.modes[m] }))}
        value={value.mode}
        onValueChange={(mode) => set({ mode })}
      />
      {value.mode === 'fixed' ? (
        <div className="flex flex-wrap gap-4">
          {pct(C.fixed, 'fixed')}
          {idleAfter}
        </div>
      ) : null}
      {value.mode === 'auto' ? (
        <div className="flex flex-wrap gap-4">
          {pct(C.ready, 'ready')}
          {pct(C.idle, 'idle')}
          {idleAfter}
        </div>
      ) : null}
      {value.mode !== 'system' ? (
        <div className="grid gap-3">
          <span className="text-sm font-medium">
            {timeZone ? `${C.sleep} · ${zoneLabel(timeZone)}` : C.sleep}
          </span>
          {value.sleep.map((w, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: windows have no id and are edited in place
              key={i}
              className="grid gap-3 rounded-md border border-border bg-surface-sunken p-3"
            >
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {DAYS.map((n) => (
                  <CheckboxField
                    key={n}
                    label={C.days[n]}
                    checked={w.days.includes(n)}
                    onCheckedChange={(on) =>
                      setWindow(i, {
                        days:
                          on === true
                            ? [...w.days, n].sort((a, b) => a - b)
                            : w.days.filter((d) => d !== n),
                      })
                    }
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <FormField label={C.sleepFrom}>
                  {(p) => (
                    <Input
                      {...p}
                      type="time"
                      value={w.from}
                      onChange={(e) => setWindow(i, { from: e.target.value })}
                    />
                  )}
                </FormField>
                <FormField label={C.sleepTo}>
                  {(p) => (
                    <Input
                      {...p}
                      type="time"
                      value={w.to}
                      onChange={(e) => setWindow(i, { to: e.target.value })}
                    />
                  )}
                </FormField>
                <IconButton
                  label={C.removeWindow}
                  icon={<X aria-hidden />}
                  onClick={() => set({ sleep: value.sleep.filter((_, j) => j !== i) })}
                />
              </div>
            </div>
          ))}
          {value.sleep.length < MAX_SLEEP_WINDOWS ? (
            <div>
              <Button
                variant="secondary"
                size="sm"
                iconStart={<Plus aria-hidden />}
                onClick={() =>
                  set({
                    sleep: [
                      ...value.sleep,
                      { days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' },
                    ],
                  })
                }
              >
                {C.sleepAdd}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
