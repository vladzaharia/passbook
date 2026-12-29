import { BARCODE_FORMATS } from '@/passkit/schema/constants.ts';
import { type BarcodeSettings, readBarcode } from '@/shared/designer-ops/apply-more.ts';
import { SwitchRow } from '../../../ui/index.ts';
import { RollingField } from '../rolling/rolling-field.tsx';
import { useDesigner } from './context.tsx';
import { PickEdit, SourcePicker, TextEdit } from './controls.tsx';
import { LiveCodeAnchorPicker } from './live-code-anchor.tsx';
import { BARCODE_TEXT_EMPTY, barcodeTextMissing } from './local-issues.ts';
import { LookupSettings } from './scan/lookup-settings.tsx';
import { OfflineBarcodeNote } from './scan/offline-barcode-note.tsx';
import { ProfileChecks } from './scan/profile-checks.tsx';

const label = (f: string) =>
  f.replace('PKBarcodeFormat', '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');

export function BarcodeSection() {
  const { doc, edit } = useDesigner();
  const s = readBarcode(doc);
  const set = (patch: Partial<BarcodeSettings>, merge?: string) =>
    edit({ op: 'barcode', settings: { ...s, ...patch } }, merge);
  return (
    <div className="grid gap-4">
      <SwitchRow
        label="Show a barcode"
        checked={s.enabled}
        onCheckedChange={(enabled) =>
          set({ enabled, ...(enabled && !s.staticMessage ? { staticMessage: 'SAMPLE' } : {}) })
        }
      />
      {s.enabled ? (
        <>
          <PickEdit
            label="Format"
            value={s.format}
            options={BARCODE_FORMATS.map((f) => ({ value: f, label: label(f) }))}
            onPick={(format) => set({ format })}
          />
          <SourcePicker
            label="Message"
            source={s.message}
            scanCode
            staticLabel="Text in the template"
            onChange={(message) => set({ message })}
          />
          <OfflineBarcodeNote />
          {s.message.kind === 'static' ? (
            <TextEdit
              label="Message text"
              value={s.staticMessage}
              merge="bc-message"
              error={barcodeTextMissing(doc) ? BARCODE_TEXT_EMPTY : undefined}
              op={(v) => ({ op: 'barcode', settings: { ...s, staticMessage: v } })}
            />
          ) : null}
          <SourcePicker
            label="Alt text from"
            data-tour="dz-barcode-alt"
            source={s.altText}
            quadCode
            staticLabel="Text in the template"
            onChange={(altText) => set({ altText })}
          />
          {s.altText.kind === 'static' ? (
            <TextEdit
              label="Alt text"
              value={s.staticAlt}
              merge="bc-alt"
              help="Printed under the code."
              op={(v) => ({ op: 'barcode', settings: { ...s, staticAlt: v } })}
            />
          ) : null}
        </>
      ) : null}
      <RollingField />
      <LiveCodeAnchorPicker />
      <LookupSettings />
      <ProfileChecks />
    </div>
  );
}
