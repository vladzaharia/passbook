import { z } from 'zod';
import { ART_SLOTS, type ArtSlot } from '@/shared/designer-ops/apply-stamps.ts';
import type { DraftAsset } from '@/shared/designer-ops/doc.ts';
import { toBase64 } from '@/shared/designer-ops/images.ts';
import type { DesignerHost } from './host.tsx';

const STAMP_CARD = encodeURIComponent('baked:starter-stamp-card');
const Active = z.object({ activeVersion: z.string().nullable() });

/** The Stamp card's four art files, as new files for the draft. */
export async function fetchBlueprintArt(
  { api, loadAsset }: Pick<DesignerHost, 'api' | 'loadAsset'>,
  orgId: string | undefined,
): Promise<Partial<Record<ArtSlot, DraftAsset>>> {
  const query = { orgId };
  const { activeVersion } = await api.get(`/api/v1/templates/${STAMP_CARD}`, Active, { query });
  if (!activeVersion) throw new Error('The Stamp card art is not available.');
  const out: Partial<Record<ArtSlot, DraftAsset>> = {};
  await Promise.all(
    ART_SLOTS.map(async ({ slot, file }) => {
      const path = `/api/v1/templates/${STAMP_CARD}/versions/${activeVersion}/assets/${encodeURIComponent(file)}`;
      const url = orgId ? `${path}?orgId=${encodeURIComponent(orgId)}` : path;
      const blob = await loadAsset(url).catch(() => {
        throw new Error('The Stamp card art did not load. Try again.');
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      out[slot] = {
        name: file,
        slot: 'source',
        scale: 1,
        size: bytes.length,
        upload: toBase64(bytes),
      };
    }),
  );
  return out;
}
