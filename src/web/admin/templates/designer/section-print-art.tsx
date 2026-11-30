import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  PRINT_ART_SLOTS,
  type PrintArtSlot,
  printArtMinPx,
  printArtResolution,
} from '@/passkit/template/paper-assets.ts';
import { isSlotImage, previewAssetMap, readPng, toBase64 } from '@/shared/designer-ops/images.ts';
import { IconButton } from '../../../ui/index.ts';
import { ImageSlotRow } from '../../passes/detail/image-slot-row.tsx';
import '../../passes/passes.css';
import { MAX_ASSET_BYTES, TOO_BIG } from '../../passes/png.ts';
import { useLoadedUrl } from './assets.ts';
import { useDesigner } from './context.tsx';

const LABEL: Record<PrintArtSlot, string> = {
  'print-front': 'Print front',
  'print-back': 'Print back',
  'print-logo': 'Print logo',
  'print-sponsor-1': 'Sponsor 1',
  'print-sponsor-2': 'Sponsor 2',
  'print-sponsor-3': 'Sponsor 3',
  'print-sponsor-4': 'Sponsor 4',
  'print-sponsor-5': 'Sponsor 5',
};

function PrintArtRow({ slot }: { slot: PrintArtSlot }) {
  const { doc, edit, assetBase, readOnly } = useDesigner();
  const [problem, setProblem] = useState<string>();
  const [soft, setSoft] = useState<string>();
  const current = doc.assets.find((a) => isSlotImage(a, slot));
  const url = useLoadedUrl(
    current ? previewAssetMap([current], assetBase)[current.name] : undefined,
  );
  const need = printArtMinPx(slot);
  const label = LABEL[slot];

  async function take(file: File) {
    if (file.size > MAX_ASSET_BYTES) return setProblem(TOO_BIG);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const png = readPng(bytes);
    if (!png) {
      setSoft(undefined);
      return setProblem('Use a PNG file.');
    }
    setProblem(undefined);
    setSoft(printArtResolution(slot, png.width, png.height) ?? undefined);
    edit({
      op: 'image',
      slot,
      asset: {
        name: `${slot}.png`,
        slot,
        scale: 1,
        size: bytes.length,
        width: png.width,
        height: png.height,
        upload: toBase64(bytes),
      },
    });
  }
  return (
    <ImageSlotRow
      target={`images:${slot}`}
      label={label}
      thumb={{ url: url ?? null }}
      detail={current?.width ? `${current.width} × ${current.height} px` : undefined}
      needs={`${need.long} × ${need.short} px`}
      error={problem}
      warning={soft}
      disabled={readOnly}
      onFile={(f) => void take(f)}
      action={current ? 'Replace' : 'Add'}
      trailing={
        current ? (
          <IconButton
            label={`Remove ${label.toLowerCase()}`}
            icon={<Trash2 aria-hidden />}
            variant="ghost"
            size="sm"
            disabled={readOnly}
            onClick={() => {
              setSoft(undefined);
              edit({ op: 'image', slot, asset: null });
            }}
          />
        ) : null
      }
    />
  );
}

/** Print-only art: kept with the template, never in the pass. */
export function PrintArtSection() {
  return (
    <ul className="grid gap-2" aria-label="Print images">
      {PRINT_ART_SLOTS.map((slot) => (
        <PrintArtRow key={slot} slot={slot} />
      ))}
    </ul>
  );
}
